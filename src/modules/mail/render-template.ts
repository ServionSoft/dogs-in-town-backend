const VARIABLE = /\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g

export function escapeHtml(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;")
}

export function requiredVariablesPresent(template: string, required: string[], values: Record<string, string>) {
  return required.every((name) => Boolean(values[name]?.trim()) && template.includes(`{{${name}}}`) || Boolean(values[name]?.trim()))
}

export function missingVariables(required: string[], values: Record<string, string>) {
  return required.filter((name) => !values[name]?.trim())
}

export function renderTemplate(template: string, values: Record<string, string>, html: boolean) {
  return template.replace(VARIABLE, (_match, name: string) => {
    const raw = values[name] ?? ""
    return html ? escapeHtml(raw) : raw
  })
}

export function wrapEmail(title: string, body: string, footer: string) {
  return `<!doctype html><html><body style="font-family:Arial,sans-serif;color:#1f2933;line-height:1.5"><h1 style="font-size:20px">${escapeHtml(title)}</h1><p>${body.replace(/\n/g, "<br>")}</p><p style="color:#52606d;font-size:12px">${escapeHtml(footer)}</p></body></html>`
}
