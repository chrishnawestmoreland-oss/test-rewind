// Redact secret-shaped values from captured test output before it is
// printed or stored. The tool reports failures, never credentials.

const PATTERNS: { re: RegExp; replacement: string }[] = [
  { re: /sk-[A-Za-z0-9_-]{16,}/g, replacement: "sk-[REDACTED]" },
  { re: /sk-ant-[A-Za-z0-9_-]{16,}/g, replacement: "sk-ant-[REDACTED]" },
  { re: /ghp_[A-Za-z0-9]{20,}/g, replacement: "ghp_[REDACTED]" },
  { re: /gho_[A-Za-z0-9]{20,}/g, replacement: "gho_[REDACTED]" },
  { re: /AKIA[0-9A-Z]{16}/g, replacement: "AKIA[REDACTED]" },
  { re: /xox[baprs]-[A-Za-z0-9-]{10,}/g, replacement: "xox[REDACTED]" },
  { re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/g, replacement: "-----BEGIN [REDACTED] PRIVATE KEY-----" },
  // key = "value" / token: 'value' assignments (case-insensitive key name).
  {
    re: /((?:api[_-]?key|access[_-]?token|auth[_-]?token|client[_-]?secret|password|passwd|secret|bearer)[\"']?\s*[:=]\s*[\"'])([^\"'\s]{4,})([\"'])/gi,
    replacement: "$1[REDACTED]$3",
  },
  // Basic-auth credentials embedded in a URL.
  { re: /(https?:\/\/)[^/\s:@]+:[^/\s@]+@/gi, replacement: "$1[REDACTED]@" },
  // Database URLs with an embedded password: scheme://user:pass@host
  { re: /((?:postgres|mysql|mongodb(?:\+srv)?|redis):\/\/[^\s/:@]+:)[^\s/@]+@/gi, replacement: "$1[REDACTED]@" },
  // Long bearer-ish tokens.
  { re: /Bearer\s+[A-Za-z0-9._-]{20,}/g, replacement: "Bearer [REDACTED]" },
  // JWT-shaped strings.
  { re: /\beyJ[A-Za-z0-9_-]+\.eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, replacement: "[REDACTED-JWT]" },
];

export function redact(text: string): string {
  let out = text;
  for (const { re, replacement } of PATTERNS) {
    out = out.replace(re, replacement);
  }
  return out;
}
