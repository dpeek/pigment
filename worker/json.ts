export function json(
  body: unknown,
  status = 200,
  headers?: HeadersInit,
): Response {
  const response = Response.json(body, { status, headers });
  response.headers.set("Cache-Control", "no-store");
  response.headers.set("Referrer-Policy", "no-referrer");
  return response;
}

export async function readJson(
  request: Request,
  limit: number,
): Promise<unknown> {
  if (!request.body) throw new Error("Expected a JSON body.");
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let text = "",
    size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return JSON.parse(text + decoder.decode());
    size += value.byteLength;
    if (size > limit) {
      void reader.cancel();
      throw new RangeError("Request body exceeds the size limit.");
    }
    text += decoder.decode(value, { stream: true });
  }
}
