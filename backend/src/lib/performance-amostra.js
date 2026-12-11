/**
 * Amostra de pontualidade "em tempo real" (API londrisul.online) -> três blocos
 * { ok, late, early } em %: TCGL, LondriSul e o total (média simples dos dois).
 * Mesma regra de pages/performance-tempo-real.html, para o gráfico do dia gravado no
 * banco ficar idêntico ao que a página mostra ao vivo.
 */

const toPct = (v) => {
  if (v == null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

const bloco = (ok, late, early) => ({ ok: toPct(ok), late: toPct(late), early: toPct(early) });

function mediaCampo(lista, campo) {
  const vals = lista.map((g) => toPct(g[campo])).filter((v) => v != null);
  return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
}

const mediaVal = (a, b) => (a != null && b != null ? (a + b) / 2 : (a ?? b ?? null));

export function ehTcgl(g) {
  return String(g?.nome || "").toUpperCase().includes("TCGL") || Number(g?.id) === 9;
}

export function amostraDoPayload(payload) {
  const garagens = Array.isArray(payload?.garagens) ? payload.garagens : [];
  const tcglG = garagens.find(ehTcgl);
  const lsG = garagens.filter((g) => !ehTcgl(g) && !g.excluida);
  const r = payload?.resumo || {};
  const tcgl = tcglG
    ? bloco(tcglG.onTimePercent, tcglG.latePercent, tcglG.earlyPercent)
    : bloco(null, null, null);
  const ls = r.no_horario != null
    ? bloco(r.no_horario, r.atrasado, r.adiantado)
    : bloco(mediaCampo(lsG, "onTimePercent"), mediaCampo(lsG, "latePercent"), mediaCampo(lsG, "earlyPercent"));
  const total = {
    ok: mediaVal(tcgl.ok, ls.ok),
    late: mediaVal(tcgl.late, ls.late),
    early: mediaVal(tcgl.early, ls.early)
  };
  return { tcgl, ls, total, atualizado: String(payload?.atualizado_em || payload?.capturado_em || "") };
}

/** Data (AAAA-MM-DD) e slot de 5 min (0..287) no horário de São Paulo. */
export function dataESlotSP(ref = new Date()) {
  const p = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hour12: false
  }).formatToParts(ref);
  const g = (t) => (p.find((x) => x.type === t) || {}).value || "00";
  return { data: `${g("year")}-${g("month")}-${g("day")}`, slot: (Number(g("hour")) % 24) * 12 + Math.floor(Number(g("minute")) / 5) };
}

/** Uma amostra só vale se tiver ao menos um número do total (API fora do ar devolve vazio). */
export function amostraValida(a) {
  return Boolean(a) && [a.total?.ok, a.total?.late, a.total?.early].some((v) => v != null);
}
