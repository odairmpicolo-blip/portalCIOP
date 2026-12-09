import { Router } from "express";
import { query } from "../db.js";
import { config } from "../config.js";
import { asyncHandler, HttpError } from "../lib/http.js";
import { amostraDoPayload, amostraValida, dataESlotSP } from "../lib/performance-amostra.js";

/**
 * Gráfico do dia da pontualidade em tempo real, gravado no banco.
 *
 * Não há coletor agendado: quem abre a página dispara a coleta. GET /dia olha se o
 * slot de 5 min atual já tem amostra; se não, busca a API do mapa AQUI (servidor) e
 * grava. Assim o que entra no banco nunca vem do navegador (rota pública sem escrita)
 * e a TV sempre aberta mantém o dia completo.
 */

const router = Router();

const SLOT_MIN_MS = 4 * 60 * 1000;
let tabelaPronta = false;
let coletando = null;
let ultimaTentativa = 0;

async function garantirTabela() {
  if (tabelaPronta) return;
  await query(`CREATE TABLE IF NOT EXISTS performance_amostras (
    data_ref TEXT NOT NULL, slot INTEGER NOT NULL, ts BIGINT NOT NULL,
    ok DOUBLE PRECISION, late DOUBLE PRECISION, early DOUBLE PRECISION,
    tcgl_ok DOUBLE PRECISION, tcgl_late DOUBLE PRECISION, tcgl_early DOUBLE PRECISION,
    ls_ok DOUBLE PRECISION, ls_late DOUBLE PRECISION, ls_early DOUBLE PRECISION,
    atualizado TEXT, PRIMARY KEY (data_ref, slot))`);
  tabelaPronta = true;
}

async function buscarAmostra() {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 8000);
  try {
    const sep = config.performanceMapaApi.includes("?") ? "&" : "?";
    const res = await fetch(config.performanceMapaApi + sep + "t=" + Date.now(), { signal: ctl.signal, headers: { "Cache-Control": "no-store" } });
    if (!res.ok) throw new Error("HTTP " + res.status);
    const payload = await res.json();
    if (!payload || payload.ok === false) throw new Error("API inválida");
    return amostraDoPayload(payload);
  } finally {
    clearTimeout(timer);
  }
}

async function gravarAmostra(data, slot, a) {
  await query(
    `INSERT INTO performance_amostras
       (data_ref, slot, ts, ok, late, early, tcgl_ok, tcgl_late, tcgl_early, ls_ok, ls_late, ls_early, atualizado)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
     ON CONFLICT (data_ref, slot) DO UPDATE SET
       ts=EXCLUDED.ts, ok=EXCLUDED.ok, late=EXCLUDED.late, early=EXCLUDED.early,
       tcgl_ok=EXCLUDED.tcgl_ok, tcgl_late=EXCLUDED.tcgl_late, tcgl_early=EXCLUDED.tcgl_early,
       ls_ok=EXCLUDED.ls_ok, ls_late=EXCLUDED.ls_late, ls_early=EXCLUDED.ls_early,
       atualizado=EXCLUDED.atualizado`,
    [data, slot, Date.now(), a.total.ok, a.total.late, a.total.early,
      a.tcgl.ok, a.tcgl.late, a.tcgl.early, a.ls.ok, a.ls.late, a.ls.early, a.atualizado]
  );
}

/** Coleta o slot atual se ainda não houver amostra; uma coleta por vez por instância. */
async function coletarSeFaltar() {
  const { data, slot } = dataESlotSP();
  const agora = Date.now();
  if (coletando) return coletando;
  if (agora - ultimaTentativa < 20000) return null;
  ultimaTentativa = agora;
  coletando = (async () => {
    try {
      const r = await query("SELECT ts FROM performance_amostras WHERE data_ref=$1 AND slot=$2", [data, slot]);
      if (r.rows[0] && agora - Number(r.rows[0].ts) < SLOT_MIN_MS) return;
      const a = await buscarAmostra();
      if (amostraValida(a)) await gravarAmostra(data, slot, a);
    } catch (err) {
      console.warn("performance-horas: coleta falhou:", err.message);
    } finally {
      coletando = null;
    }
  })();
  return coletando;
}

/** Chamado pelo agendamento (EventBridge, a cada 5 min): grava mesmo sem ninguém na página. */
export async function coletarAgora() {
  await garantirTabela();
  ultimaTentativa = 0;
  await coletarSeFaltar();
  const { data, slot } = dataESlotSP();
  return { data, slot };
}

/**
 * Repasse público da API do mapa. O navegador chama AQUI e não a origem, então a chave da
 * origem não precisa mais estar nas páginas. Cache de 15 s por instância; se a origem falhar,
 * serve a última resposta por até 5 min.
 */
let mapaCache = { ts: 0, payload: null };
router.get("/mapa", asyncHandler(async (_req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const agora = Date.now();
  if (mapaCache.payload && agora - mapaCache.ts < 15000) return res.json(mapaCache.payload);
  try {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 8000);
    try {
      const sep = config.performanceMapaApi.includes("?") ? "&" : "?";
      const r = await fetch(config.performanceMapaApi + sep + "t=" + agora, { signal: ctl.signal, headers: { "Cache-Control": "no-store" } });
      if (!r.ok) throw new Error("HTTP " + r.status);
      const payload = await r.json();
      if (!payload || payload.ok === false) throw new Error("API inválida");
      mapaCache = { ts: agora, payload };
    } finally {
      clearTimeout(timer);
    }
  } catch (err) {
    console.warn("performance-horas: repasse do mapa falhou:", err.message);
    if (!mapaCache.payload || agora - mapaCache.ts > 5 * 60 * 1000) throw new HttpError(502, "API do mapa indisponível", "MAPA_INDISPONIVEL");
  }
  res.json(mapaCache.payload);
}));

router.get("/dia", asyncHandler(async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const hoje = dataESlotSP().data;
  const data = String(req.query.data || hoje);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(data)) throw new HttpError(400, "data inválida (use AAAA-MM-DD)", "DATA_INVALIDA");
  await garantirTabela();
  if (data === hoje) await coletarSeFaltar();
  const r = await query(
    `SELECT slot, ts, ok, late, early, tcgl_ok, tcgl_late, tcgl_early, ls_ok, ls_late, ls_early, atualizado
       FROM performance_amostras WHERE data_ref=$1 ORDER BY slot`, [data]
  );
  const num = (v) => (v == null ? null : Number(v));
  const pontos = r.rows.map((x) => ({
    slot: Number(x.slot), ts: Number(x.ts),
    ok: num(x.ok), late: num(x.late), early: num(x.early),
    tcgl: { ok: num(x.tcgl_ok), late: num(x.tcgl_late), early: num(x.tcgl_early) },
    ls: { ok: num(x.ls_ok), late: num(x.ls_late), early: num(x.ls_early) },
    atualizado: x.atualizado || ""
  }));
  res.json({ ok: true, data, origem: "dsql", pontos });
}));

export default router;
