// Board IDs identify stored content. Only a link key grants access.
export const boardIdPattern =
  "[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}";
export const linkKeyPattern = `(?:[A-Za-z0-9_-]{22}|${boardIdPattern})`;

export function agentPath(mode: "new" | "edit" | "view", key: string) {
  return "/agent?" + mode + "=" + key;
}

export function agentPrompt(path: string) {
  return "Follow " + new URL(path, location.origin).href;
}
