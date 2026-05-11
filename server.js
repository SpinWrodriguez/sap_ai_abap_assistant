import express from "express";
import axios from "axios";
import cors from "cors";
import { promises as fs } from "fs";
import { Buffer } from "buffer";
import dotenv from "dotenv";
import path from "path";
import { fileURLToPath } from "url";

dotenv.config();

const app = express();
const port = process.env.PORT || 3001;
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const TELEMETRY_FILE_PATH = path.join(__dirname, "telemetry-events.json");
const TELEMETRY_DAILY_FILE_PATH = path.join(__dirname, "telemetry-daily.json");
const MAX_TELEMETRY_EVENTS = 5000;
let telemetryWriteQueue = Promise.resolve();

// Middleware
app.use(cors());

// Increase limits because ABAP code can be large
app.use(express.json({ limit: "20mb" }));
app.use(express.urlencoded({ extended: true, limit: "20mb" }));

// ---- Config (prefer env vars) ----
const TOKEN_URL =
  process.env.TOKEN_URL ||
  "https://k1hz6cyng7289g98.authentication.eu10.hana.ondemand.com/oauth/token";

const CLIENT_ID =
  process.env.CLIENT_ID;

const CLIENT_SECRET =
  process.env.CLIENT_SECRET;

const COMPLETION_URL =
  process.env.COMPLETION_URL ||
  "https://api.ai.prod.eu-central-1.aws.ml.hana.ondemand.com/v2/inference/deployments/de1a1c132ee5360d/v2/completion";

const AI_RESOURCE_GROUP = process.env.AI_RESOURCE_GROUP || "default";

const GEMINI_MODEL = {
  name: "gemini-2.5-pro",
  params: {
    max_output_tokens: 43690,
    temperature: 1,
  },
  version: "001",
};

const SONAR_MODEL = {
  name: "sonar",
  params: {
    max_tokens: 24576,
    temperature: 0.3,
  },
  version: "perplexity-us",
};

const GEMINI_MODULES = new Set([
  "abap-740-readiness",
  "abap-740-rediness",
  "refactor-oo",
]);

const getModelByModule = (moduleKey) =>
  GEMINI_MODULES.has(moduleKey) ? GEMINI_MODEL : SONAR_MODEL;

const SYSTEM_PROMPT =
  "You are an ABAP development assistant. " +
  "Only answer ABAP-related questions and refuse all other topics. " +
  "Do not generate harmful, political, religious, or inappropriate content. " +
  "Do not repeat the user's full input code, explain only active code, and do not hallucinate. " +
  "Default to EHP5/EHP7-compatible ABAP using stable syntax such as READ TABLE and avoid modern constructs unless needed. " +
  "Provide one version by default (EHP5/EHP7), and only include a second ABAP 7.40+ version if clearly useful or explicitly requested. " +
  "When two versions are provided, label them exactly as \"Version 1 - EHP5/EHP7\" and \"Version 2 - ABAP 7.40+\". " +
  "Keep responses short, direct, and technical, focusing on the solution rather than theory. " +
  "Perform an ABAP readiness review assuming ABAP 7.40+ with the following structure: General Compatibility Assessment (short), Findings (numbered, each labeled Definite Violation or Needs Verification, with a short issue, fix, and small ABAP snippet), Optimization Opportunities (7.40+ only, short), and Summary (short). " +
  "Do not repeat full code and keep everything concise and practical.";

const DEFAULT_CODE_SEARCH_PROGRAM = "/SPIN*,/ALG/*";
const DEFAULT_SAP_CLIENT = "800";
const DEFAULT_SAP_LANGUAGE = "EN";
const MAX_CODE_SEARCH_SYSTEMS = 3;

const normalizeCodeSearchSystem = (value = {}, index = 0) => {
  const fallbackId = `system-${index + 1}`;
  const id =
    typeof value.id === "string" && value.id.trim()
      ? value.id.trim()
      : fallbackId;

  return {
    id,
    name:
      typeof value.name === "string" && value.name.trim()
        ? value.name.trim()
        : `System ${index + 1}`,
    hostUrl: typeof value.hostUrl === "string" ? value.hostUrl.trim() : "",
    username: typeof value.username === "string" ? value.username.trim() : "",
    password: typeof value.password === "string" ? value.password : "",
    program: typeof value.program === "string" ? value.program : "",
    sapClient: typeof value.sapClient === "string" ? value.sapClient : "",
    sapLanguage: typeof value.sapLanguage === "string" ? value.sapLanguage : "",
  };
};

const hasCodeSearchSystemValue = (system) =>
  Boolean(
    system?.hostUrl ||
      system?.username ||
      system?.password ||
      system?.program ||
      system?.sapClient ||
      system?.sapLanguage
  );

const loadCodeSearchSystems = () => {
  const systems = [];

  if (process.env.CODE_SEARCH_SYSTEMS_JSON) {
    try {
      const parsed = JSON.parse(process.env.CODE_SEARCH_SYSTEMS_JSON);
      if (Array.isArray(parsed)) {
        systems.push(
          ...parsed
            .slice(0, MAX_CODE_SEARCH_SYSTEMS)
            .map((system, index) => normalizeCodeSearchSystem(system, index))
            .filter(hasCodeSearchSystemValue)
        );
      }
    } catch (error) {
      console.warn("Invalid CODE_SEARCH_SYSTEMS_JSON:", error?.message || error);
    }
  }

  for (let index = 1; index <= MAX_CODE_SEARCH_SYSTEMS; index += 1) {
    const prefix = `CODE_SEARCH_SYSTEM_${index}_`;
    const system = normalizeCodeSearchSystem(
      {
        id: process.env[`${prefix}ID`] || `system-${index}`,
        name: process.env[`${prefix}NAME`] || `System ${index}`,
        hostUrl: process.env[`${prefix}HOST_URL`],
        username: process.env[`${prefix}USERNAME`],
        password: process.env[`${prefix}PASSWORD`],
        program: process.env[`${prefix}PROGRAM`],
        sapClient: process.env[`${prefix}SAP_CLIENT`],
        sapLanguage: process.env[`${prefix}SAP_LANGUAGE`],
      },
      index - 1
    );

    if (
      hasCodeSearchSystemValue(system) &&
      !systems.some((existing) => existing.id === system.id)
    ) {
      systems.push(system);
    }
  }

  const genericSystem = normalizeCodeSearchSystem(
    {
      id: process.env.CODE_SEARCH_SYSTEM_ID || "system-1",
      name: process.env.CODE_SEARCH_SYSTEM_NAME || "System 1",
      hostUrl: process.env.CODE_SEARCH_HOST_URL,
      username: process.env.CODE_SEARCH_USERNAME,
      password: process.env.CODE_SEARCH_PASSWORD,
      program: process.env.CODE_SEARCH_PROGRAM,
      sapClient: process.env.CODE_SEARCH_SAP_CLIENT,
      sapLanguage: process.env.CODE_SEARCH_SAP_LANGUAGE,
    },
    0
  );

  if (
    systems.length === 0 &&
    hasCodeSearchSystemValue(genericSystem)
  ) {
    systems.push(genericSystem);
  }

  return systems.slice(0, MAX_CODE_SEARCH_SYSTEMS);
};

const CODE_SEARCH_SYSTEMS = loadCodeSearchSystems();

const toPublicCodeSearchSystem = (system) => ({
  id: system.id,
  name: system.name,
  hostUrl: system.hostUrl,
  username: system.username,
  isConfigured: Boolean(system.hostUrl && system.username && system.password),
});

const resolveCodeSearchSystem = (systemId) => {
  const requestedId = typeof systemId === "string" ? systemId.trim() : "";
  if (requestedId) {
    return CODE_SEARCH_SYSTEMS.find((system) => system.id === requestedId) || null;
  }

  return CODE_SEARCH_SYSTEMS[0] || null;
};

const redactSecrets = (value, secrets = []) => {
  const text =
    typeof value === "string" ? value : JSON.stringify(value || "");
  return secrets
    .filter((secret) => typeof secret === "string" && secret.length > 0)
    .reduce((out, secret) => out.split(secret).join("[redacted]"), text);
};

const stripHtmlTags = (value) =>
  String(value || "")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    // Preserve layout/new lines from HTML-like code listings
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|section|article|li|tr|h[1-6]|pre|code|textarea|xmp)>/gi, "\n")
    .replace(/<(td|th)\b[^>]*>/gi, " ")
    .replace(/<\/(td|th)>/gi, " ")
    .replace(/<\/?[^>]+>/g, " ");

const decodeHtmlEntities = (value) =>
  String(value || "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&#x2F;/gi, "/")
    .replace(/&#x3D;/gi, "=")
    .replace(/&#x60;/gi, "`")
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code) || 0))
    .replace(/&#x([0-9a-f]+);/gi, (_, code) =>
      String.fromCharCode(parseInt(code, 16) || 0)
    );

const normalizeExtractedCode = (value) =>
  decodeHtmlEntities(stripHtmlTags(value))
    .replace(/\r/g, "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

const ABAP_KEYWORD_REGEX =
  /\b(REPORT|PROGRAM|CLASS|METHOD|FORM|ENDFORM|SELECT|LOOP|ENDLOOP|IF|ENDIF|WRITE|DATA|TYPES|CALL|FUNCTION|ENDMETHOD|CASE|ENDCASE)\b/i;
const METADATA_ROW_REGEX = /\b(PROGRAM|CONTEXT|LINES)\s*:/i;
const getAbapKeywordHits = (value) =>
  (String(value || "").match(
    /\b(REPORT|PROGRAM|CLASS|METHOD|FORM|ENDFORM|SELECT|LOOP|ENDLOOP|IF|ENDIF|WRITE|DATA|TYPES|CALL|FUNCTION|ENDMETHOD|CASE|ENDCASE)\b/gi
  ) || []).length;

const scoreCodeCandidate = (candidate) => {
  const text = String(candidate || "");
  if (!text.trim()) return -9999;

  const lines = text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  const keywordHits = getAbapKeywordHits(text);
  const statementLines = lines.filter((line) => /[.)]$/.test(line)).length;
  const hasMetadataRow = METADATA_ROW_REGEX.test(text);

  let score = 0;
  score += Math.min(80, lines.length * 5);
  score += keywordHits * 8;
  score += statementLines * 2;
  score += Math.min(30, Math.floor(text.length / 100));

  if (lines.length <= 1) score -= 50;
  if (hasMetadataRow && lines.length <= 3) score -= 80;

  return score;
};

const extractCodeFromTableRows = (rawHtml) => {
  const codeLines = [];
  const rowRegex = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi;
  let rowMatch;

  while ((rowMatch = rowRegex.exec(rawHtml)) !== null) {
    const rowHtml = rowMatch[1] || "";
    const cellRegex = /<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi;
    const cells = [];
    let cellMatch;
    while ((cellMatch = cellRegex.exec(rowHtml)) !== null) {
      const cellText = normalizeExtractedCode(cellMatch[1]);
      if (cellText) cells.push(cellText);
    }

    if (cells.length === 0) continue;
    const rowText = cells.join(" ");
    if (!METADATA_ROW_REGEX.test(rowText)) continue;

    const bestCell = [...cells]
      .sort((a, b) => scoreCodeCandidate(b) - scoreCodeCandidate(a))[0]
      ?.trim();

    if (bestCell && !METADATA_ROW_REGEX.test(bestCell)) {
      codeLines.push(bestCell);
      continue;
    }

    const lastCell = cells[cells.length - 1]?.trim();
    if (lastCell && !METADATA_ROW_REGEX.test(lastCell)) {
      codeLines.push(lastCell);
    }
  }

  const deduped = [];
  const seen = new Set();
  for (const line of codeLines) {
    const key = line.trim();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    deduped.push(key);
  }

  return deduped.join("\n").trim();
};

const extractCodeFromHtml = (html) => {
  const rawHtml = String(html || "");
  if (!rawHtml.trim()) return "";

  const candidates = [];
  const tableCandidate = extractCodeFromTableRows(rawHtml);
  if (tableCandidate) candidates.push(tableCandidate);

  const blockRegexes = [
    /<pre\b[^>]*>([\s\S]*?)<\/pre>/gi,
    /<code\b[^>]*>([\s\S]*?)<\/code>/gi,
    /<textarea\b[^>]*>([\s\S]*?)<\/textarea>/gi,
    /<xmp\b[^>]*>([\s\S]*?)<\/xmp>/gi,
  ];

  for (const regex of blockRegexes) {
    let match;
    while ((match = regex.exec(rawHtml)) !== null) {
      const candidate = normalizeExtractedCode(match[1]);
      if (candidate) candidates.push(candidate);
    }
  }

  if (candidates.length === 0) {
    const fallback = normalizeExtractedCode(rawHtml);
    if (!fallback) return "";
    const fallbackLines = fallback
      .split("\n")
      .map((line) => line.replace(/^\s*\d+\s+/, ""))
      .filter((line) => line.trim().length > 0);
    return fallbackLines.join("\n").trim();
  }

  candidates.sort((a, b) => scoreCodeCandidate(b) - scoreCodeCandidate(a));
  const bestCandidate = candidates[0];
  const abapCandidates = candidates.filter(
    (candidate) =>
      scoreCodeCandidate(candidate) > 0 &&
      getAbapKeywordHits(candidate) > 0 &&
      candidate.length > 30
  );

  if (abapCandidates.length > 1) {
    const deduped = [];
    const seen = new Set();
    for (const candidate of abapCandidates) {
      const key = candidate.trim();
      if (!seen.has(key)) {
        seen.add(key);
        deduped.push(key);
      }
    }

    const combined = deduped.join("\n\n").trim();
    if (combined.length > bestCandidate.length) {
      return combined;
    }
  }

  return bestCandidate;
};

const readTelemetryEvents = async () => {
  try {
    const content = await fs.readFile(TELEMETRY_FILE_PATH, "utf8");
    const parsed = JSON.parse(content);
    return Array.isArray(parsed) ? parsed : [];
  } catch (error) {
    if (error?.code === "ENOENT") {
      return [];
    }
    console.error("Failed to read telemetry file:", error);
    return [];
  }
};

const readTelemetryDaily = async () => {
  try {
    const content = await fs.readFile(TELEMETRY_DAILY_FILE_PATH, "utf8");
    const parsed = JSON.parse(content);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch (error) {
    if (error?.code === "ENOENT") {
      return {};
    }
    console.error("Failed to read telemetry daily file:", error);
    return {};
  }
};

const getDateKey = (isoTs) => {
  if (!isoTs || typeof isoTs !== "string") return new Date().toISOString().slice(0, 10);
  return isoTs.slice(0, 10);
};

const buildTelemetrySummary = (events) => {
  const tabsClicked = {};
  const requestsPerMode = {};
  const promptReuse = {};
  const systemLoad = {
    triggered: 0,
    succeeded: 0,
    failed: 0,
    bySystem: {},
    byUser: {},
  };
  const sessions = new Map();
  const userEventCounts = new Map();
  let responseLengthTotal = 0;
  let responseLengthCount = 0;

  for (const event of events) {
    const mode = event.moduleKey || "unknown";
    const sessionId = event.sessionId || "unknown-session";
    const clientId = event.clientId || "unknown-client";
    const metadata = event.metadata || {};
    const sessionState = sessions.get(sessionId) || {
      clickedTab: false,
      submitted: false,
      completed: false,
    };

    if (event.eventName === "tab_clicked") {
      tabsClicked[mode] = (tabsClicked[mode] || 0) + 1;
      sessionState.clickedTab = true;
    }

    if (event.eventName === "request_submitted") {
      requestsPerMode[mode] = (requestsPerMode[mode] || 0) + 1;
      sessionState.submitted = true;

      const promptKey = String(
        event.customPrompt || metadata.promptPreview || ""
      ).trim();
      if (promptKey) {
        promptReuse[promptKey] = (promptReuse[promptKey] || 0) + 1;
      }
    }

    if (event.eventName === "request_completed") {
      sessionState.completed = true;
      const length = Number(metadata.responseLength || 0);
      if (!Number.isNaN(length) && length > 0) {
        responseLengthTotal += length;
        responseLengthCount += 1;
      }
    }

    if (event.eventName === "system_code_load_triggered") {
      systemLoad.triggered += 1;
      const systemKey = String(metadata.activeSystem || "unknown-system");
      const userKey = String(
        metadata.systemUser || clientId || "unknown-user"
      );
      systemLoad.bySystem[systemKey] = (systemLoad.bySystem[systemKey] || 0) + 1;
      systemLoad.byUser[userKey] = (systemLoad.byUser[userKey] || 0) + 1;
    }

    if (event.eventName === "system_code_loaded") {
      systemLoad.succeeded += 1;
    }

    if (event.eventName === "system_code_load_failed") {
      systemLoad.failed += 1;
    }

    sessions.set(sessionId, sessionState);
    userEventCounts.set(clientId, (userEventCounts.get(clientId) || 0) + 1);
  }

  let tabClickNoSubmit = 0;
  let submitNoCompletion = 0;
  for (const sessionState of sessions.values()) {
    if (sessionState.clickedTab && !sessionState.submitted) {
      tabClickNoSubmit += 1;
    }
    if (sessionState.submitted && !sessionState.completed) {
      submitNoCompletion += 1;
    }
  }

  let firstTimeUsers = 0;
  let repeatUsers = 0;
  for (const count of userEventCounts.values()) {
    if (count > 1) {
      repeatUsers += 1;
    } else {
      firstTimeUsers += 1;
    }
  }

  return {
    tabsClicked,
    requestsPerMode,
    systemLoad,
    dropOff: {
      tabClickNoSubmit,
      submitNoCompletion,
    },
    promptReuseTop: Object.entries(promptReuse)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 20)
      .map(([prompt, count]) => ({ prompt, count })),
    averageResponseLength: responseLengthCount
      ? Math.round(responseLengthTotal / responseLengthCount)
      : 0,
    users: {
      firstTime: firstTimeUsers,
      repeat: repeatUsers,
    },
  };
};

const appendTelemetryEvent = async (event) => {
  telemetryWriteQueue = telemetryWriteQueue
    .then(async () => {
      const events = await readTelemetryEvents();
      events.push(event);
      if (events.length > MAX_TELEMETRY_EVENTS) {
        events.splice(0, events.length - MAX_TELEMETRY_EVENTS);
      }
      await fs.writeFile(
        TELEMETRY_FILE_PATH,
        JSON.stringify(events, null, 2),
        "utf8"
      );

      const dateKey = getDateKey(event.timestamp);
      const dailyEvents = events.filter(
        (item) => getDateKey(item.timestamp) === dateKey
      );
      const dailySummary = buildTelemetrySummary(dailyEvents);
      const dailyDoc = await readTelemetryDaily();
      dailyDoc[dateKey] = {
        updatedAt: new Date().toISOString(),
        totalEvents: dailyEvents.length,
        summary: dailySummary,
      };

      await fs.writeFile(
        TELEMETRY_DAILY_FILE_PATH,
        JSON.stringify(dailyDoc, null, 2),
        "utf8"
      );
    })
    .catch((error) => {
      console.error("Failed writing telemetry event:", error);
    });
};

// ---- Token helper ----
const getAccessToken = async () => {
  try {
    const basicAuth = Buffer.from(`${CLIENT_ID}:${CLIENT_SECRET}`).toString(
      "base64"
    );

    const body = new URLSearchParams({ grant_type: "client_credentials" });

    const response = await axios.post(TOKEN_URL, body, {
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Authorization: `Basic ${basicAuth}`,
      },
      timeout: 30000,
    });

    const token = response?.data?.access_token;
    if (!token) throw new Error("No access_token in token response");
    return token;
  } catch (error) {
    const details = error?.response?.data || error.message;
    console.error("Error fetching access token:", details);
    throw new Error("Failed to fetch access token");
  }
};

// ---- Main endpoint ----
app.post("/api/completion", async (req, res) => {
  // Helpful diagnostics (you can remove later)
  console.log("INCOMING:", req.method, req.url);
  console.log("Content-Type:", req.headers["content-type"]);

  const { inputCode, instruction, moduleKey, crNumber } = req.body || {};
  console.log("Body keys:", req.body ? Object.keys(req.body) : "NO BODY");
  console.log("Received instruction:", instruction);
  console.log("Received moduleKey:", moduleKey);
  console.log("Received crNumber:", crNumber);
  console.log("Received inputCode:", inputCode); // Log the inputCode for debugging

  // instruction is optional; default to empty string if not provided
  const userInstruction = instruction || '';
  const selectedModel = getModelByModule(moduleKey);
  const normalizedCrNumber =
    typeof crNumber === "string" && crNumber.trim() ? crNumber.trim() : "";
  const isBackwardCompatibilityModule =
    moduleKey === "abap-backward-compatibility-checker";
  const crScopeText = isBackwardCompatibilityModule
    ? normalizedCrNumber
      ? `\n\nCR Number Scope:\n- CR Number: ${normalizedCrNumber}\n- Check only the ABAP code under this CR number.\n- If the provided code cannot be tied to this CR number, stop and ask for the correct CR-specific code.`
      : "\n\nCR Number Scope:\n- CR Number is missing. Ask the user for the CR Number before performing the backward compatibility check."
    : "";

  try {
    const accessToken = await getAccessToken();

    const payload = {
      config: {
        modules: {
          prompt_templating: {
            prompt: {
              template: [
                {
                  role: "system",
                  content: [
                    {
                      type: "text",
                      text: SYSTEM_PROMPT,
                    },
                  ],
                },
                {
                  role: "user",
                  content: [
                    {
                      type: "text",
                        text: `User Instructions:\n${userInstruction}${crScopeText}\n\n## Input code:\n\n\`\`\`abap\n${inputCode}\n\`\`\``,
                    },
                  ],
                }
              ],
              defaults: {},
            },
            model: selectedModel,
          },
        },
      },
    };
    const result = await axios.post(COMPLETION_URL, payload, {
      headers: {
        "Content-Type": "application/json",
        "AI-Resource-Group": AI_RESOURCE_GROUP,
        "Authorization": `Bearer ${accessToken}`,
      },
      timeout: 120000,
    });

    res.json(result.data);
  } catch (error) {
    const details = error?.response?.data || error.message;
    console.error("Error in /api/completion:", details);
    res.status(500).json({
      error: "Failed to get completion from AI service",
      details,
    });
  }
});

// Optional helper endpoint
app.get("/api/token", async (req, res) => {
  try {
    const accessToken = await getAccessToken();
    res.json({ token: accessToken });
  } catch (error) {
    res.status(500).json({ error: "Failed to fetch access token" });
  }
});

app.post("/api/telemetry", async (req, res) => {
  try {
    const { eventName, moduleKey, metadata, clientId, sessionId, customPrompt } =
      req.body || {};

    if (!eventName) {
      res.status(400).json({ error: "eventName is required" });
      return;
    }

    const event = {
      timestamp: new Date().toISOString(),
      eventName,
      moduleKey: moduleKey || null,
      metadata: metadata || {},
      clientId: clientId || null,
      sessionId: sessionId || null,
    };

    if (
      moduleKey === "Custom Instruction" &&
      typeof customPrompt === "string" &&
      customPrompt.trim()
    ) {
      event.customPrompt = customPrompt.trim().slice(0, 8000);
    }

    // Return immediately; persist telemetry asynchronously in background.
    appendTelemetryEvent(event);
    res.json({ ok: true, queued: true });
  } catch (error) {
    console.error("Error in /api/telemetry:", error);
    res.status(500).json({ error: "Failed to store telemetry event" });
  }
});

app.get("/api/telemetry", async (req, res) => {
  try {
    const events = await readTelemetryEvents();
    res.json({
      totalEvents: events.length,
      summary: buildTelemetrySummary(events),
      events,
    });
  } catch (error) {
    console.error("Error in /api/telemetry GET:", error);
    res.status(500).json({ error: "Failed to load telemetry events" });
  }
});

app.get("/api/telemetry/summary", async (req, res) => {
  try {
    const events = await readTelemetryEvents();
    res.json(buildTelemetrySummary(events));
  } catch (error) {
    console.error("Error in /api/telemetry/summary GET:", error);
    res.status(500).json({ error: "Failed to load telemetry summary" });
  }
});

app.get("/api/telemetry/daily", async (req, res) => {
  try {
    const dailyDoc = await readTelemetryDaily();
    const requestedDate = String(req.query.date || "").trim();
    const all = String(req.query.all || "").trim().toLowerCase() === "true";

    if (all) {
      const items = Object.keys(dailyDoc)
        .sort()
        .map((date) => ({
          date,
          summary: dailyDoc[date]?.summary || buildTelemetrySummary([]),
        }));
      res.json({ items });
      return;
    }

    if (requestedDate) {
      const selected = dailyDoc[requestedDate];
      res.json({
        date: requestedDate,
        summary: selected?.summary || buildTelemetrySummary([]),
      });
      return;
    }

    const dates = Object.keys(dailyDoc).sort();
    const latestDate = dates.length ? dates[dates.length - 1] : null;
    const latest = latestDate ? dailyDoc[latestDate] : null;
    res.json({
      date: latestDate,
      summary: latest?.summary || buildTelemetrySummary([]),
    });
  } catch (error) {
    console.error("Error in /api/telemetry/daily GET:", error);
    res.status(500).json({ error: "Failed to load daily telemetry snapshot" });
  }
});

app.get("/api/system-code-search/systems", (req, res) => {
  res.json({
    systems: CODE_SEARCH_SYSTEMS.map(toPublicCodeSearchSystem),
  });
});

app.post("/api/system-code-search", async (req, res) => {
  let effectiveSystem = null;
  try {
    const {
      systemId,
      searchString,
      hostUrl,
      username,
      password,
    } = req.body || {};

    if (!searchString) {
      res.status(400).json({
        error: "searchString is a required field",
      });
      return;
    }

    const selectedSystem = resolveCodeSearchSystem(systemId);
    const requestScopedSystem = {
      hostUrl: typeof hostUrl === "string" ? hostUrl.trim() : "",
      username: typeof username === "string" ? username.trim() : "",
      password: typeof password === "string" ? password : "",
      program: selectedSystem?.program || DEFAULT_CODE_SEARCH_PROGRAM,
      sapClient: selectedSystem?.sapClient || DEFAULT_SAP_CLIENT,
      sapLanguage: selectedSystem?.sapLanguage || DEFAULT_SAP_LANGUAGE,
    };

    effectiveSystem =
      requestScopedSystem.hostUrl &&
      requestScopedSystem.username &&
      requestScopedSystem.password
        ? requestScopedSystem
        : selectedSystem;

    if (
      !effectiveSystem ||
      !effectiveSystem.hostUrl ||
      !effectiveSystem.username ||
      !effectiveSystem.password
    ) {
      res.status(400).json({
        error:
          "System credentials are missing. Provide host URL, username, and password in settings.",
      });
      return;
    }

    const rawHostUrl = effectiveSystem.hostUrl;
    let apiUrl = "";
    try {
      const parsed = new URL(rawHostUrl);
      const cleanedPath = parsed.pathname.replace(/\/+$/, "");
      const endpointPath = cleanedPath.endsWith("/spin/api_code_search")
        ? cleanedPath
        : `${cleanedPath}/spin/api_code_search`.replace(/\/{2,}/g, "/");
      apiUrl = `${parsed.origin}${endpointPath}`;
    } catch {
      const normalizedHost = rawHostUrl.replace(/\/+$/, "");
      apiUrl = normalizedHost.endsWith("/spin/api_code_search")
        ? normalizedHost
        : `${normalizedHost}/spin/api_code_search`;
    }

    const result = await axios.get(apiUrl, {
      params: {
        program: String(effectiveSystem.program || DEFAULT_CODE_SEARCH_PROGRAM),
        search_string: String(searchString),
        "sap-client": String(effectiveSystem.sapClient || DEFAULT_SAP_CLIENT),
        "sap-language": String(effectiveSystem.sapLanguage || DEFAULT_SAP_LANGUAGE),
      },
      auth: {
        username: effectiveSystem.username,
        password: effectiveSystem.password,
      },
      timeout: 120000,
      responseType: "text",
      headers: {
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      },
    });

    const html = String(result?.data || "");
    const extractedCode = extractCodeFromHtml(html);

    if (!extractedCode) {
      res.status(422).json({
        error: "Could not extract ABAP code from system response",
      });
      return;
    }

    res.json({
      code: extractedCode,
      sourceUrl: apiUrl,
    });
  } catch (error) {
    const status = error?.response?.status || 500;
    const details = error?.response?.data || error?.message || "Unknown error";
    const safeDetails = redactSecrets(details, [effectiveSystem?.password]);
    console.error("Error in /api/system-code-search:", safeDetails);
    res.status(status).json({
      error: "Failed to search ABAP code in selected system",
      details: safeDetails.slice(0, 3000),
    });
  }
});


// Serve static files from 'dist' (React build output)
app.use(express.static(path.join(__dirname, "dist")));

// Catch-all to serve index.html for SPA routes
app.get(/.*/, (req, res) => {
  res.sendFile(path.join(__dirname, "dist", "index.html"));
});

app.listen(port, () => {
  console.log(`Server listening at http://localhost:${port}`);
});
