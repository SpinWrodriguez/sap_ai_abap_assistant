import React, { useEffect, useMemo, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { MODULES } from '../abap-api';
import './App.css';

// Simple icon components matching the module icon names
const ICON_MAP = {
  BookOpen: () => <span role="img" aria-label="book">{String.fromCodePoint(0x1F4D6)}</span>,
  RefreshCw: () => <span role="img" aria-label="refresh">{String.fromCodePoint(0x1F504)}</span>,
  Gauge: () => <span role="img" aria-label="performance">{String.fromCodePoint(0x23F1)}{String.fromCodePoint(0xFE0F)}</span>,
  FlaskConical: () => <span role="img" aria-label="test">{String.fromCodePoint(0x1F9EA)}</span>,
  Sparkles: () => <span role="img" aria-label="clean">{String.fromCodePoint(0x2728)}</span>,
  Cloud: () => <span role="img" aria-label="readiness">{String.fromCodePoint(0x2601)}{String.fromCodePoint(0xFE0F)}</span>,
};

const MODULE_EXAMPLES = {
  'code-explainer': `METHOD calculate_total.
  DATA lv_total TYPE p DECIMALS 2.
  LOOP AT it_items INTO DATA(ls_item).
    lv_total = lv_total + ls_item-amount.
  ENDLOOP.
  rv_total = lv_total.
ENDMETHOD.`,
  'refactor-oo': `FORM process_data USING it_data TYPE STANDARD TABLE.
  LOOP AT it_data INTO DATA(ls_data).
    PERFORM validate USING ls_data.
    PERFORM save USING ls_data.
  ENDLOOP.
ENDFORM.`,
  'performance-review': `LOOP AT lt_vbak INTO DATA(ls_vbak).
  SELECT * FROM vbap INTO TABLE @DATA(lt_vbap)
    WHERE vbeln = @ls_vbak-vbeln.
ENDLOOP.`,
  'clean-code': `METHOD run.
  DATA x TYPE i.
  x = 0.
  LOOP AT lt_data INTO DATA(ls_data).
    IF ls_data-flag = 'X'.
      x = x + 1.
    ENDIF.
  ENDLOOP.
  gv_count = x.
ENDMETHOD.`,
  'abap-740-readiness': `READ TABLE lt_items INTO ls_item WITH KEY id = lv_id.
IF sy-subrc = 0.
  lv_name = ls_item-name.
ENDIF.`,
  'abap-backward-compatibility-checker': `METHOD apply_discount.
  IF iv_customer = 'VIP'.
    rv_discount = iv_amount * '0.10'.
  ELSE.
    rv_discount = iv_amount * '0.02'.
  ENDIF.
ENDMETHOD.`,
  'Custom Instruction': `METHOD demo_method.
  " Paste your ABAP code here
ENDMETHOD.`
};

const MODULE_SUBTITLES = {
  'code-explainer': 'Understand legacy ABAP faster',
  'refactor-oo': 'Break large methods into cleaner classes',
  'performance-review': 'Spot expensive DB and loop patterns',
  'abap-740-readiness': 'Modernize syntax safely',
  'abap-backward-compatibility-checker': 'Enforce cross-release ABAP compatibility rules',
  'clean-code': 'Improve readability and maintainability',
  'Custom Instruction': 'Write your own focused ABAP prompt'
};

const TELEMETRY_CLIENT_KEY = 'abap_assistant_client_id';
const SYSTEMS_STORAGE_KEY = 'abap_assistant_systems';
const ACTIVE_SYSTEM_STORAGE_KEY = 'abap_assistant_active_system_id';
const MAX_SYSTEMS = 3;

const makeId = (prefix) => `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

const createDefaultSystems = () =>
  Array.from({ length: MAX_SYSTEMS }, (_, idx) => ({
    id: `system-${idx + 1}`,
    name: `System ${idx + 1}`,
    hostUrl: '',
    username: '',
    password: '',
    isConfigured: false,
  }));

const normalizeSystems = (value) => {
  const defaults = createDefaultSystems();
  if (!Array.isArray(value)) {
    return defaults;
  }

  return defaults.map((fallback, idx) => {
    const raw = value[idx] || {};
    return {
      ...fallback,
      name:
        typeof raw.name === 'string' && raw.name.trim()
          ? raw.name.trim()
          : fallback.name,
      hostUrl: typeof raw.hostUrl === 'string' ? raw.hostUrl : '',
      username: typeof raw.username === 'string' ? raw.username : '',
      password: typeof raw.password === 'string' ? raw.password : '',
      isConfigured: Boolean(raw.hostUrl && raw.username && raw.password),
    };
  });
};

const sanitizeSystemsForStorage = (items) =>
  normalizeSystems(items).map(({ id, name, hostUrl, username, password }) => ({
    id,
    name,
    hostUrl,
    username,
    password,
  }));

function App() {
  const [inputCode, setInputCode] = useState('');
  const [instruction, setInstruction] = useState('');
  const [response, setResponse] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [selectedModule, setSelectedModule] = useState(null);
  const [isSampleLoaded, setIsSampleLoaded] = useState(false);
  const [searchString, setSearchString] = useState('');
  const [isSystemLoading, setIsSystemLoading] = useState(false);
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [systems, setSystems] = useState(() => {
    try {
      const parsed = JSON.parse(localStorage.getItem(SYSTEMS_STORAGE_KEY) || 'null');
      return normalizeSystems(parsed);
    } catch {
      return createDefaultSystems();
    }
  });
  const [activeSystemId, setActiveSystemId] = useState(() => {
    const stored = localStorage.getItem(ACTIVE_SYSTEM_STORAGE_KEY);
    return stored || 'system-1';
  });

  const responseRef = useRef(null);
  const codeInputRef = useRef(null);
  const codePreviewRef = useRef(null);
  const menuRef = useRef(null);
  const clientIdRef = useRef('');
  const sessionIdRef = useRef(makeId('session'));

  const activeSystem = useMemo(
    () => systems.find((system) => system.id === activeSystemId) || systems[0],
    [systems, activeSystemId]
  );

  const hasActiveSystemConfig = Boolean(
    activeSystem?.hostUrl?.trim() &&
    activeSystem?.username?.trim() &&
    activeSystem?.password
  );

  const trackTelemetry = async (eventName, metadata = {}, extras = {}) => {
    try {
      await fetch('/api/telemetry', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          eventName,
          moduleKey: selectedModule,
          metadata,
          clientId: clientIdRef.current,
          sessionId: sessionIdRef.current,
          ...extras,
        }),
      });
    } catch (error) {
      console.error('Telemetry send failed:', error);
    }
  };

  useEffect(() => {
    const existing = localStorage.getItem(TELEMETRY_CLIENT_KEY);
    if (existing) {
      clientIdRef.current = existing;
    } else {
      const created = makeId('client');
      localStorage.setItem(TELEMETRY_CLIENT_KEY, created);
      clientIdRef.current = created;
    }

    trackTelemetry('session_started');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    localStorage.setItem(SYSTEMS_STORAGE_KEY, JSON.stringify(sanitizeSystemsForStorage(systems)));
  }, [systems]);

  useEffect(() => {
    localStorage.setItem(ACTIVE_SYSTEM_STORAGE_KEY, activeSystemId);
  }, [activeSystemId]);

  useEffect(() => {
    const onMouseDown = (event) => {
      if (!menuRef.current?.contains(event.target)) {
        setIsMenuOpen(false);
      }
    };

    document.addEventListener('mousedown', onMouseDown);
    return () => {
      document.removeEventListener('mousedown', onMouseDown);
    };
  }, []);

  const handleModuleClick = (key) => {
    const shouldPreserveUserCode = Boolean(inputCode.trim()) && !isSampleLoaded;

    if (selectedModule === key) {
      setSelectedModule(null);
      setInstruction('');
      if (!shouldPreserveUserCode) {
        setInputCode('');
        setIsSampleLoaded(false);
      }
      trackTelemetry('tab_deselected', {}, { moduleKey: key });
    } else {
      setSelectedModule(key);
      if (key === 'Custom Instruction') {
        setInstruction('');
      } else {
        setInstruction(MODULES[key].instruction);
      }
      if (!shouldPreserveUserCode) {
        setInputCode(MODULE_EXAMPLES[key] || '');
        setIsSampleLoaded(true);
      }
      trackTelemetry('tab_clicked', { subtitle: MODULE_SUBTITLES[key] || '' }, { moduleKey: key });
    }
  };

  const escapeHtml = (unsafe) =>
    unsafe
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');

  const highlightABAP = (code) => {
    if (!code) return '';
    const keywords = [
      'CLASS', 'ENDCLASS', 'METHOD', 'METHODS', 'ENDMETHOD', 'PUBLIC', 'PRIVATE', 'PROTECTED', 'SECTION',
      'INTERFACE', 'ENDINTERFACE', 'IMPLEMENTATION', 'ENDIMPLEMENTATION', 'INHERITING', 'FROM', 'REDEFINITION',
      'FINAL', 'ABSTRACT', 'CREATE', 'OBJECT', 'SUPER', 'ME', 'ALIAS', 'CAST', 'DATA', 'TYPES', 'CONSTANTS',
      'STATICS', 'FIELD-SYMBOLS', 'FIELD-SYMBOL', 'RANGES', 'REF', 'TO', 'VALUE', 'CLEAR', 'FREE', 'MOVE',
      'CORRESPONDING', 'WRITE', 'CALL', 'IMPORTING', 'EXPORTING', 'CHANGING', 'RECEIVING', 'RAISING',
      'EXCEPTIONS', 'IF', 'ELSE', 'ELSEIF', 'ENDIF', 'CASE', 'WHEN', 'ENDCASE', 'DO', 'ENDDO', 'WHILE',
      'ENDWHILE', 'LOOP', 'ENDLOOP', 'CHECK', 'CONTINUE', 'EXIT', 'RETURN', 'TRY', 'CATCH', 'ENDTRY',
      'CLEANUP', 'RAISE', 'ASSERT', 'SELECT', 'FROM', 'WHERE', 'INTO', 'TABLE', 'INNER', 'JOIN', 'LEFT',
      'RIGHT', 'OUTER', 'ON', 'GROUP', 'BY', 'HAVING', 'ORDER', 'UP', 'TO', 'ROWS', 'FOR', 'ALL',
      'ENTRIES', 'DISTINCT', 'INSERT', 'UPDATE', 'DELETE', 'MODIFY', 'APPEND', 'COLLECT', 'READ',
      'SORT', 'DELETE', 'ADJACENT', 'DUPLICATES', 'DESCRIBE', 'LINES', 'BINARY', 'SEARCH', 'NEW',
      'FORM', 'ENDFORM', 'PERFORM', 'FUNCTION', 'ENDFUNCTION', 'FUNCTION-POOL', 'MODULE', 'ENDMODULE',
      'INCLUDE', 'PROGRAM', 'REPORT', 'INITIALIZATION', 'START-OF-SELECTION', 'END-OF-SELECTION', 'AT',
      'SELECTION-SCREEN', 'TOP-OF-PAGE', 'END-OF-PAGE', 'MESSAGE', 'OTHERS', 'IS', 'NOT', 'INITIAL',
      'BOUND', 'AND', 'OR', 'LIKE', 'TYPE', 'OPTIONAL', 'DEFAULT', 'PARAMETERS', 'SELECT-OPTIONS', 'ENDREPORT',
      'ASSIGN', 'LET', 'COND', 'SWITCH', 'FILTER', 'REDUCE', 'LINE_EXISTS', 'XSDBOOL', 'CONCATENATE', 'WITH KEY'
    ];

    let out = escapeHtml(code);
    out = out.replace(/('[^']*')/g, '<span class="abap-string">$1</span>');
    out = out.replace(/(".*$)/gm, '<span class="abap-comment">$1</span>');
    for (const kw of keywords) {
      const re = new RegExp('\\b' + kw + '\\b', 'gi');
      out = out.replace(re, `<span class="abap-keyword">${kw}</span>`);
    }
    return out;
  };

  const normalizeResponse = (text) => {
    if (!text) return text;
    if (text.includes('```')) return text;

    const abapStartRegex = /^\s*(CLASS|FORM|METHOD|DATA|IF|LOOP|SELECT|WRITE|PROGRAM|FIELD-SYMBOLS|REPORT|FUNCTION|PUBLIC|PRIVATE|METHODS|CALL|EXPORTING|IMPORTING)\b/i;
    const lines = text.split(/\r?\n/);
    const out = [];
    let buffer = [];

    const flushBuffer = () => {
      if (buffer.length === 0) return;
      if (buffer.length >= 2) {
        out.push('```abap');
        out.push(...buffer);
        out.push('```');
      } else {
        out.push(...buffer);
      }
      buffer = [];
    };

    for (const line of lines) {
      if (abapStartRegex.test(line)) {
        buffer.push(line);
      } else {
        if (buffer.length > 0) {
          flushBuffer();
        }
        out.push(line);
      }
    }

    flushBuffer();
    return out.join('\n');
  };

  const handleInputChange = (event) => {
    setInputCode(event.target.value);
    if (isSampleLoaded) {
      setIsSampleLoaded(false);
    }
  };

  const handleCodeBoxFocus = () => {
    if (isSampleLoaded) {
      setInputCode('');
      setIsSampleLoaded(false);
    }
  };

  const handleCodeScroll = (event) => {
    if (!codePreviewRef.current) return;
    codePreviewRef.current.scrollTop = event.target.scrollTop;
    codePreviewRef.current.scrollLeft = event.target.scrollLeft;
  };

  const handleInstructionChange = (event) => {
    setInstruction(event.target.value);
  };

  const handleSystemFieldChange = (index, field, value) => {
    setSystems((prev) =>
      prev.map((item, idx) =>
        idx === index
          ? {
              ...item,
              [field]:
                field === 'name'
                  ? (value || '').slice(0, 40)
                  : value,
              isConfigured: Boolean(
                (field === 'hostUrl' ? value : item.hostUrl)?.trim() &&
                (field === 'username' ? value : item.username)?.trim() &&
                (field === 'password' ? value : item.password)
              ),
            }
          : item
      )
    );
  };

  const handleLoadFromSystem = async () => {
    const trimmedSearch = searchString.trim();
    if (!trimmedSearch) {
      setResponse('Please provide a CR number (for example CR10727).');
      return;
    }

    if (!hasActiveSystemConfig) {
      setResponse('The selected system needs host URL, username, and password before loading code.');
      return;
    }

    setIsSystemLoading(true);
    setResponse('');

    await trackTelemetry('system_code_load_triggered', {
      activeSystemId: activeSystem?.id || null,
      activeSystem: activeSystem?.name || null,
      systemUser: activeSystem?.username ? String(activeSystem.username).trim() : null,
      searchStringLength: trimmedSearch.length,
      searchStringPreview: trimmedSearch.slice(0, 80),
    });

    try {
      const result = await fetch('/api/system-code-search', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          systemId: activeSystem.id,
          searchString: trimmedSearch,
          hostUrl: activeSystem.hostUrl,
          username: activeSystem.username,
          password: activeSystem.password,
        }),
      });

      const rawBody = await result.text();
      let data = {};
      if (rawBody) {
        try {
          data = JSON.parse(rawBody);
        } catch {
          data = { details: rawBody };
        }
      }
      if (!result.ok) {
        const message = data?.details || data?.error || `HTTP error ${result.status}`;
        throw new Error(typeof message === 'string' ? message : 'Failed to load from system');
      }

      setInputCode(data.code || '');
      setIsSampleLoaded(false);
      setResponse(`Loaded ABAP code from ${activeSystem.name} for CR number "${trimmedSearch}".`);

      await trackTelemetry('system_code_loaded', {
        activeSystemId: activeSystem?.id || null,
        activeSystem: activeSystem.name,
        systemUser: activeSystem?.username ? String(activeSystem.username).trim() : null,
        searchStringLength: trimmedSearch.length,
        loadedCodeLength: (data.code || '').length,
      });
    } catch (error) {
      console.error('Error fetching system code:', error);
      setResponse(`Error loading ABAP code from system: ${error?.message || 'Unknown error'}`);
      await trackTelemetry('system_code_load_failed', {
        activeSystemId: activeSystem?.id || null,
        activeSystem: activeSystem?.name || null,
        systemUser: activeSystem?.username ? String(activeSystem.username).trim() : null,
        error: error?.message || 'unknown',
      });
    } finally {
      setIsSystemLoading(false);
    }
  };

  const handleSubmit = async () => {
    const trimmedSearch = searchString.trim();
    if (selectedModule === 'abap-backward-compatibility-checker' && !trimmedSearch) {
      setResponse('Please enter a CR number before running Backward Compatibility Checker.');
      return;
    }

    setIsLoading(true);
    setResponse('');

    const url = '/api/completion';
    const payload = {
      inputCode,
      instruction,
      moduleKey: selectedModule,
      crNumber: trimmedSearch || null,
    };

    await trackTelemetry('request_submitted', {
      inputLength: inputCode.length,
      promptLength: instruction.length,
      promptPreview: instruction.slice(0, 160),
    }, selectedModule === 'Custom Instruction'
      ? { customPrompt: instruction }
      : {});

    try {
      const result = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload)
      });

      const rawBody = await result.text();
      let data = {};
      if (rawBody) {
        try {
          data = JSON.parse(rawBody);
        } catch {
          data = { details: rawBody };
        }
      }
      if (!result.ok) {
        throw new Error(data?.details || data?.error || `HTTP error! status: ${result.status}`);
      }
      const content = data.final_result?.choices?.[0]?.message?.content || JSON.stringify(data);
      const normalized = normalizeResponse(content);
      setResponse(normalized);
      await trackTelemetry('request_completed', {
        responseLength: normalized.length,
      });
    } catch (error) {
      console.error('Error fetching data:', error);
      setResponse('Error fetching data. Please check the console for more details.');
      await trackTelemetry('request_failed', { error: error?.message || 'unknown' });
    } finally {
      setIsLoading(false);
    }
  };

  const isCrLockedModule = selectedModule === 'abap-backward-compatibility-checker';

  return (
    <div className="app">
      <header>
        <div className="logo">ABAP Assistant</div>
        <div className="header-actions" ref={menuRef}>
          <button
            className="menu-button"
            type="button"
            onClick={() => setIsMenuOpen((prev) => !prev)}
            aria-label="Open menu"
            title="Menu"
          >
            {'\u2630'}
          </button>
          {isMenuOpen && (
            <div className="menu-dropdown">
              <button
                className="menu-dropdown-item"
                type="button"
                onClick={() => {
                  setIsMenuOpen(false);
                  setIsSettingsOpen(true);
                }}
              >
                System Settings
              </button>
            </div>
          )}
          <button
            className="refresh-button"
            type="button"
            onClick={() => {
              setInputCode('');
              setResponse('');
              setSearchString('');
            }}
            title="Clear"
          >
            {'\u21bb'}
          </button>
        </div>
      </header>

      <div className="module-bar">
        {Object.keys(MODULES).map((key) => {
          const mod = MODULES[key];
          const Icon = ICON_MAP[mod.icon];
          const isActive = selectedModule === key;
          return (
            <button
              key={key}
              onClick={() => handleModuleClick(key)}
              className={`module-chip${isActive ? ' module-chip-active' : ''}`}
              title={`${mod.label} - ${MODULE_SUBTITLES[key] || 'ABAP assistant mode'}`}
            >
              {Icon && <Icon />}
              {mod.label}
            </button>
          );
        })}
      </div>

      <div className="main-content">
        <div className="container left-panel" style={{ flex: 1 }}>
          <h2 className="section-title">Instructions</h2>
          <textarea
            className={`instructions-box${selectedModule !== 'Custom Instruction' ? ' instructions-disabled' : ''}`}
            value={instruction}
            onChange={handleInstructionChange}
            placeholder={selectedModule === 'Custom Instruction' ? 'Type your custom instruction here...' : 'Select "Custom Instruction" to edit...'}
            rows={4}
            disabled={selectedModule !== 'Custom Instruction'}
          />

          <div className="code-header-row">
            <h2 className="section-title code-title">ABAP Code</h2>
            <button className="send-button" onClick={handleSubmit} disabled={isLoading}>
              {isLoading ? 'Processing...' : 'Send'}
            </button>
          </div>

          <div className="system-load-row">
            <select
              className="system-select"
              value={activeSystem?.id || 'system-1'}
              onChange={(event) => setActiveSystemId(event.target.value)}
            >
              {systems.map((system) => (
                <option key={system.id} value={system.id}>
                  {system.name?.trim() || 'Unnamed System'}
                </option>
              ))}
            </select>
            <input
              className="search-string-input"
              type="text"
              value={searchString}
              onChange={(event) => setSearchString(event.target.value)}
              placeholder="CR Number (e.g. CR10727)"
            />
            <button
              className="send-button load-system-button"
              type="button"
              onClick={handleLoadFromSystem}
              disabled={isSystemLoading || !searchString.trim()}
              title={hasActiveSystemConfig ? 'Load ABAP code from selected system' : 'Configure host URL, username, and password first'}
            >
              {isSystemLoading ? 'Loading...' : 'Load from System'}
            </button>
          </div>

          <div className={`code-editor-shell${isCrLockedModule ? ' code-editor-shell-locked' : ''}`}>
            <pre ref={codePreviewRef} className="code-box-preview" aria-hidden="true">
              <code dangerouslySetInnerHTML={{ __html: highlightABAP(inputCode || ' ') }} />
            </pre>
            <textarea
              ref={codeInputRef}
              className="code-box code-box-input"
              value={inputCode}
              onChange={handleInputChange}
              onFocus={handleCodeBoxFocus}
              onScroll={handleCodeScroll}
              placeholder=""
              wrap="off"
              spellCheck={false}
              disabled={isCrLockedModule}
            />
            {!inputCode && (
              <div className="code-box-placeholder">
                {isCrLockedModule
                  ? 'ABAP code entry is disabled for this module. Use the CR Number box and Load from System.'
                  : 'Paste your ABAP code here...'}
              </div>
            )}
          </div>
        </div>

        <div className="container right-panel" style={{ flex: 1 }}>
          <h2 className="section-title">Response</h2>
          {response ? (
            <div className="response-box">
              <div ref={responseRef} className="markdown-root">
                <ReactMarkdown
                  remarkPlugins={[remarkGfm]}
                  components={{
                    code({ node, className, children }) {
                      const match = /language-(\w+)/.exec(className || '');
                      const lang = match ? match[1] : '';
                      const codeText = String(children).replace(/\n$/, '');
                      const isBlock = node?.properties?.className || lang;

                      if (!isBlock) {
                        return <strong>{children}</strong>;
                      }

                      if (lang === 'abap' || lang === 'sql') {
                        return (
                          <pre className="code-wrapper">
                            <code
                              className={`language-${lang}`}
                              dangerouslySetInnerHTML={{ __html: highlightABAP(codeText) }}
                            />
                          </pre>
                        );
                      }

                      return <span>{children}</span>;
                    }
                  }}
                >
                  {response}
                </ReactMarkdown>
              </div>
            </div>
          ) : (
            <div className="response-placeholder">
              <div className="icon"></div>
              <p>Load ABAP code from a system or paste code manually, then click Send.</p>
            </div>
          )}
        </div>
      </div>

      {isSettingsOpen && (
        <div className="settings-overlay" onClick={() => setIsSettingsOpen(false)}>
          <div className="settings-panel" onClick={(event) => event.stopPropagation()}>
            <div className="settings-panel-header">
              <h3>System Settings</h3>
              <button
                className="settings-close-button"
                type="button"
                onClick={() => setIsSettingsOpen(false)}
              >
                {'\u2715'}
              </button>
            </div>

            <p className="settings-help-text">
              Configure up to 3 systems. Credentials are stored in this browser local storage.
            </p>

            {systems.map((system, index) => (
              <div className="system-card" key={system.id}>
                <div className="system-card-header">
                  <strong>System {index + 1}</strong>
                  <label className="active-system-label">
                    <input
                      type="radio"
                      name="active-system"
                      checked={activeSystemId === system.id}
                      onChange={() => setActiveSystemId(system.id)}
                    />
                    Active
                  </label>
                </div>

                <label className="settings-label">
                  Name (shown in selector)
                  <input
                    className="settings-input"
                    type="text"
                    value={system.name}
                    onChange={(event) => handleSystemFieldChange(index, 'name', event.target.value)}
                    onBlur={(event) => {
                      if (!event.target.value.trim()) {
                        handleSystemFieldChange(index, 'name', `System ${index + 1}`);
                      }
                    }}
                    placeholder={`System ${index + 1}`}
                  />
                </label>

                <label className="settings-label">
                  Host URL
                  <input
                    className="settings-input"
                    type="text"
                    value={system.hostUrl}
                    onChange={(event) => handleSystemFieldChange(index, 'hostUrl', event.target.value)}
                    placeholder="https://x5b.spinifexit.com:44302"
                  />
                </label>

                <label className="settings-label">
                  Username
                  <input
                    className="settings-input"
                    type="text"
                    value={system.username}
                    onChange={(event) => handleSystemFieldChange(index, 'username', event.target.value)}
                    placeholder="Your user"
                  />
                </label>

                <label className="settings-label">
                  Password
                  <input
                    className="settings-input"
                    type="password"
                    value={system.password || ''}
                    onChange={(event) => handleSystemFieldChange(index, 'password', event.target.value)}
                    placeholder="Your password"
                  />
                </label>
              </div>
            ))}

            <div className="settings-panel-footer">
              <button className="settings-done-button" type="button" onClick={() => setIsSettingsOpen(false)}>
                Done
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default App;
