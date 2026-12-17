// Secret redaction. Applied to every string that ends up in any output file.
export const REDACTED = "[secret removed]";

const DIRECT = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
  /\b[spr]k_(?:live_|test_)?[A-Za-z0-9]{16,}\b/g, // Stripe sk_/pk_/rk_
  /\bsk-[A-Za-z0-9_-]{20,}\b/g, // OpenAI-style
  /\bgh[pousr]_[A-Za-z0-9]{30,}\b/g, // GitHub
  /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g, // AWS
  /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/g, // Slack
  /\bAIza[0-9A-Za-z_-]{30,}\b/g, // Google
  /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, // JWT
];

const URL_CREDS = /\b([a-z][a-z0-9+.-]*:\/\/)([^\s:@/'"`]+):([^\s@/'"`]+)@/gi;

// name = value, where name mentions key/secret/token/password/...
const GENERIC =
  /\b([A-Za-z0-9_.-]*(?:key|secret|token|passw(?:or)?d|private_key|client_secret|auth)[A-Za-z0-9_.-]*)(["']?\s*[:=]\s*)(?:(["'])((?:(?!\3)[^\n\\]|\\.){6,})\3|([^\s"'`,;)}\]]{6,}))/gi;

const looksLikeVariableRef = (v) =>
  /^(?:process\.env|import\.meta|os\.environ|os\.getenv|System\.getenv|env\.|ENV\[|getenv|config\.|settings\.|secrets\.)/i.test(v) ||
  /[.(\[]/.test(v) && /^[A-Za-z_$][\w$.()[\]'"]*$/.test(v) ||
  /^[A-Za-z_$][\w$]*$/.test(v) && !/\d/.test(v);

export function redact(text) {
  if (typeof text !== "string" || text.length < 6) return text;
  let t = text;
  for (const re of DIRECT) t = t.replace(re, REDACTED);
  t = t.replace(URL_CREDS, (_m, scheme) => `${scheme}${REDACTED}@`);
  t = t.replace(GENERIC, (m, name, sep, q, quoted, bare) => {
    if (quoted !== undefined) {
      if (q === "`" && quoted.includes("${")) return m; // template literal
      if (quoted === REDACTED || looksLikeVariableRef(quoted) && /^(?:process\.env|import\.meta|os\.)/.test(quoted)) return m;
      return `${name}${sep}${q}${REDACTED}${q}`;
    }
    if (bare === REDACTED || looksLikeVariableRef(bare)) return m;
    return `${name}${sep}${REDACTED}`;
  });
  return t;
}

export function deepRedact(v) {
  if (typeof v === "string") return redact(v);
  if (Array.isArray(v)) return v.map(deepRedact);
  if (v && typeof v === "object") {
    const o = {};
    for (const k of Object.keys(v)) o[k] = deepRedact(v[k]);
    return o;
  }
  return v;
}
