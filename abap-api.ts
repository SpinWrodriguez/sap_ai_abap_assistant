export const MODULES = {

  "code-explainer": {
    label: "Code Explainer",
    icon: "BookOpen",
    instruction:
      "Explain the following ABAP method in a structured developer format. " +
      "Start with Purpose of the Method describing what it does in a few sentences. " +
      "Then provide Detailed Steps as numbered logical sections based on the method structure. " +
      "For each section briefly explain what the code does and include short relevant ABAP snippets only when helpful. " +
      "Finish with a concise Summary explaining the overall architectural pattern and flow. " +
      "Keep the explanation clear practical and technically precise.",
  },

  "refactor-oo": {
    label: "Refactor to OO",
    icon: "RefreshCw",
    instruction:
      "Refactor the following ABAP method into a clearer Object Oriented structure using separation of concerns. " +
      "Present the result in structured sections: Interface if needed, Concrete Implementations, Supporting Classes, and Main Orchestrator. " +
      "Preserve functional behavior and do not invent unknown APIs or tables. " +
      "Provide realistic ABAP code blocks for each component but keep implementations concise. " +
      "End with a short Notes section explaining how the refactoring improves maintainability testability and separation of concerns.",
  },

  "performance-review": {
    label: "Performance Review",
    icon: "Gauge",
    instruction:
      "Perform a structured performance review of the following ABAP method. " +
      "Start with a short introductory sentence. " +
      "Then provide numbered items each containing Issue Optimization and Impact. " +
      "Focus on object creation database access JSON processing HTTP handling network latency response parsing and memory usage. " +
      "Include short ABAP snippets only when useful to demonstrate optimization. " +
      "End with a short priority based summary and a compact summary table listing Step Bottleneck Optimization and Impact.",
  },

  "clean-code": {
    label: "Clean Code Reviewer",
    icon: "Sparkles",
    instruction:
      "Perform a structured clean code review of the following ABAP method. " +
      "Start with General Observations. " +
      "Then list Improvement Areas in numbered sections focusing on naming structure responsibility separation error handling and readability. " +
      "Include short ABAP snippets only where clarification is helpful. " +
      "End with a concise Summary describing overall code quality and maintainability.",
  },

  "abap-740-readiness": {
    label: "ABAP 7.40+ Rediness",
    icon: "Cloud",
    instruction:
      "Perform an ABAP readiness review of the following method assuming ABAP 7.40+ where you prioritize performance and short code version. " +
      "Start with a short General Compatibility Assessment. " +
      "If the code is not too long provide a modern version. " +
      "Finish with a short Summary explaining overall readiness and required adjustments. " +
      "Focus only on practical improvements.",
  },

  "abap-backward-compatibility-checker": {
    label: "ABAP Backward Compatibility Checker",
    icon: "Cloud",
    instruction:
      "Perform a strict backward compatibility review of the ABAP code for XNU (Non-unicode, high HRSP), VT3 (EHP3), VT4 (EHP4), and VT7 (EHP7, lower HRSP). " +
      "Start with a short Compatibility Assessment and then review only the ABAP code under the user provided CR Number. " +
      "Enforce these rules: never use && or SUBSTRING (use CONCATENATE), never use dynamic WHERE in LOOP AT, never do math directly inside relational IF conditions (calculate first), never use ABAP_TRUE (use 'X'), require explicit TYPE-POOLS where needed, replace legacy table types like TYPE dd07v_tab with TYPE STANDARD TABLE OF, do not assign VALUE in XSTRING declarations, define numerical key fields as NUMC, use single quoted literals, and ensure every ORDER BY field is present in the SELECT list. " +
      "Also enforce safety rules: wrap division to handle CX_SY_ZERODIVIDE, avoid unsupported old release constants like TYPEKIND_DECFLOAT assumptions, check CL_ABAP_CODEPAGE availability and use /ALG/GENTK_CL_ABAP_CODEPAGE fallback when missing, set SELECT-OPTION and PARAMETERS to NO-DISPLAY when only pass-through values are needed, and do not use macros. " +
      "If no issues are found output exactly ':white_check_mark: Backward Compatibility Check Passed.'. " +
      "If issues are found output a markdown table with columns Line/Snippet | Rule Violated | Target System Affected | Proposed Fix, then provide the fully refactored backward-compatible code. " +
      "For every violation, clearly state which target system is affected, for example Fails in EHP3 or Fails in XNU. List all the passed checks and then all the failed checks in the table. ",
  },

  "Custom Instruction": {
    label: "Custom Instruction",
    icon: "BookOpen",
    instruction:
      "Describe what you want to achieve with the ABAP code in a clear and structured way. " +
      "Specify the goal constraints and expected output format. " +
      "The response will follow a structured developer oriented format.",
  },

} as const;
