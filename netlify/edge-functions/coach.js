// Coach da app Treino: recebe o pedido da app e envia-o ao Gemini.
const json = (obj, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json" } });

export default async (req) => {
  if (req.method !== "POST") return json({ error: "Usa POST." }, 405);

  const key = Netlify.env.get("GEMINI_API_KEY");
  if (!key) return json({ error: "Falta a variável GEMINI_API_KEY no Netlify." }, 500);

  const pin = Netlify.env.get("APP_PIN");
  if (pin && req.headers.get("x-app-pin") !== pin) return json({ error: "PIN errado." }, 401);

  let body;
  try { body = await req.json(); } catch { return json({ error: "Pedido inválido." }, 400); }
  const prompt = typeof body.prompt === "string" ? body.prompt : "";
  const images = Array.isArray(body.images) ? body.images.slice(0, 5) : [];
  if (!prompt || prompt.length > 200000) return json({ error: "Pedido sem texto ou demasiado grande." }, 400);

  const parts = [{ text: prompt }];
  for (const im of images) {
    if (im && typeof im.data === "string" && im.data.length < 4000000) {
      parts.push({ inline_data: { mime_type: im.mime || "image/jpeg", data: im.data } });
    }
  }

  const model = Netlify.env.get("GEMINI_MODEL") || "gemini-flash-latest";
  const generationConfig = { temperature: 0.4 };
  if (body.json) generationConfig.responseMimeType = "application/json";

  const r = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`,
    {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({ contents: [{ role: "user", parts }], generationConfig }),
    },
  );

  if (!r.ok) {
    const detail = (await r.text()).slice(0, 800);
    const msg = r.status === 429 ? "Limite gratuito do Gemini atingido. Tenta daqui a pouco."
      : r.status === 404 ? `Modelo "${model}" não encontrado. Define GEMINI_MODEL no Netlify.`
      : r.status === 400 || r.status === 403 ? "O Gemini recusou o pedido (chave ou modelo)."
      : `Erro do Gemini (${r.status}).`;
    return json({ error: msg, detail }, r.status === 429 ? 429 : 502);
  }

  return new Response(r.body, {
    headers: { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-store" },
  });
};

export const config = { path: "/api/coach" };
