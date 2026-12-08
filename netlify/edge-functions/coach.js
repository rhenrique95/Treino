// Coach da app Treino: recebe o pedido da app e envia-o ao Gemini.
const json = (obj, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json" } });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

export default async (req) => {
  try {
    return await handle(req);
  } catch (e) {
    return json({ error: "Falha na função do coach: " + String((e && e.message) || e).slice(0, 300) }, 500);
  }
};

async function handle(req) {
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
  const generationConfig = { temperature: 0.4 };
  if (body.json) generationConfig.responseMimeType = "application/json";
  const payload = JSON.stringify({ contents: [{ role: "user", parts }], generationConfig });

  // Modelo principal, depois um mais leve se o principal estiver sobrecarregado.
  const main = Netlify.env.get("GEMINI_MODEL") || "gemini-flash-latest";
  const backup = Netlify.env.get("GEMINI_MODEL_BACKUP") || "gemini-flash-lite-latest";
  const tries = [[main, 0], [main, 1500], [backup, 0], [backup, 2000]];

  let last = null, lastModel = main;
  for (const [model, delay] of tries) {
    if (delay) await wait(delay);
    lastModel = model;
    const r = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`,
      { method: "POST", headers: { "content-type": "application/json", "x-goog-api-key": key }, body: payload },
    );
    if (r.ok) {
      return new Response(r.body, {
        headers: { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-store" },
      });
    }
    last = r;
    // Só volta a tentar quando o Gemini está sobrecarregado ou o modelo não existe.
    if (![500, 503, 404].includes(r.status)) break;
  }

  const detail = (await last.text()).slice(0, 600);
  const s = last.status;
  const msg = s === 429 ? "Limite gratuito do Gemini atingido. Tenta daqui a pouco."
    : s === 503 || s === 500 ? "O Gemini está sobrecarregado neste momento. Tenta daqui a um minuto."
    : s === 404 ? `Modelo "${lastModel}" não encontrado. Define GEMINI_MODEL no Netlify.`
    : s === 400 || s === 403 ? "O Gemini recusou o pedido (chave ou modelo)."
    : `Erro do Gemini (${s}).`;
  return json({ error: msg, detail }, s === 429 ? 429 : 502);
}

export const config = { path: "/api/coach" };
