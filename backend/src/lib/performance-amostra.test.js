import test from "node:test";
import assert from "node:assert/strict";
import { amostraDoPayload, amostraValida, dataESlotSP } from "./performance-amostra.js";

test("amostraDoPayload: TCGL + resumo da LondriSul, total = média simples", () => {
  const a = amostraDoPayload({
    garagens: [{ id: 9, nome: "G.TCGLL", onTimePercent: "80", latePercent: "15", earlyPercent: "5" }],
    resumo: { no_horario: 90, atrasado: 8, adiantado: 2 },
    atualizado_em: "2026-12-09 14:00:00"
  });
  assert.deepEqual(a.tcgl, { ok: 80, late: 15, early: 5 });
  assert.deepEqual(a.ls, { ok: 90, late: 8, early: 2 });
  assert.deepEqual(a.total, { ok: 85, late: 11.5, early: 3.5 });
  assert.equal(a.atualizado, "2026-12-09 14:00:00");
});

test("amostraDoPayload: sem resumo usa a média das garagens que não são TCGL", () => {
  const a = amostraDoPayload({
    garagens: [
      { nome: "TCGL", onTimePercent: 70, latePercent: 20, earlyPercent: 10 },
      { nome: "G.A", onTimePercent: 90, latePercent: 5, earlyPercent: 5 },
      { nome: "G.B", onTimePercent: 80, latePercent: 10, earlyPercent: 10 },
      { nome: "G.X", excluida: true, onTimePercent: 0, latePercent: 0, earlyPercent: 0 }
    ]
  });
  assert.equal(a.ls.ok, 85);
  assert.equal(a.total.ok, 77.5);
});

test("amostraValida recusa payload vazio", () => {
  assert.equal(amostraValida(amostraDoPayload({})), false);
  assert.equal(amostraValida(amostraDoPayload({ resumo: { no_horario: 1 } })), true);
});

test("dataESlotSP: 14:43 em São Paulo = slot 176", () => {
  assert.deepEqual(dataESlotSP(new Date("2026-12-09T17:43:00Z")), { data: "2026-12-09", slot: 176 });
});
