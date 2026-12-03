import { expect, test } from 'claude-code/testing'

import {
  DENTRO_DOS_LIMITES,
  FORMATO_PADRAO,
  type Perfil,
  type Previsao,
  acumularHistorico,
  criarPesos,
  relevantes,
  ritmoHistorico,
  dentroDosLimites,
  eDentroDosLimites,
  lerFormato,
  lerIdioma,
  nomeLimite,
  prever,
  registrarAmostra,
  registrarAtividade,
  temFolga,
  textoAviso,
  textoDetalhe,
  textoStatus,
  vaiEsgotar,
} from './previsao'

const MIN = 60_000
const HORA = 60 * MIN
const DIA = 24 * HORA
// Quinta-feira, 12/11/2026, 14:00 no fuso da máquina
const QUI_14H = new Date(2026, 10, 12, 14, 0).getTime()
// Semana do limite de segunda 09/11 00:00 a segunda 16/11 00:00
const SEG_00H = new Date(2026, 10, 9, 0, 0).getTime()
const RENOVA_SEMANA = SEG_00H + 7 * DIA

test('5 horas: com uso agora, o ritmo recente diz a hora em que esgota', async () => {
  const perfil = registrarAtividade(undefined, QUI_14H)
  const pts = [
    { t: QUI_14H - 30 * MIN, p: 45 },
    { t: QUI_14H, p: 60 },
  ]
  const p = prever('five_hour', 60, QUI_14H + 3 * HORA, QUI_14H, pts, perfil)
  expect(p.ritmoPorHora).toBe(30)
  expect(p.origem).toBe('recente')
  // 14h-15h conta inteira (uso agora): 90%; sem padrão de horário, 30 por hora: os 10% restantes em 20 minutos
  expect(p.esgotaEm).toBe(QUI_14H + HORA + (10 / 30) * HORA)
  expect(textoStatus([p], QUI_14H)).toBe('⚠ 5h: irá esgotar 15:20 (renova 17:00)')
})

// Uso de segunda a sexta, das 8h às 18h, nas semanas anteriores a "agora"
function perfilComercial(agora: number, semanas = 4): Perfil {
  const inicio = agora - semanas * 7 * DIA
  let perfil = registrarAtividade(undefined, inicio)
  for (let t = inicio; t < agora; t += HORA) {
    const d = new Date(t)
    if (d.getDay() >= 1 && d.getDay() <= 5 && d.getHours() >= 8 && d.getHours() < 18) perfil = registrarAtividade(perfil, t)
  }
  return perfil
}

// Uso espalhado: cerca de 30% das horas, em qualquer dia e horário (sequência fixa, para o teste repetir igual)
function perfilAleatorio(agora: number, semanas = 4): Perfil {
  const inicio = agora - semanas * 7 * DIA
  let perfil = registrarAtividade(undefined, inicio)
  let semente = 7
  for (let t = inicio; t < agora; t += HORA) {
    semente = (semente * 1103515245 + 12345) % 2147483648
    if (semente / 2147483648 < 0.3) perfil = registrarAtividade(perfil, t)
  }
  return perfil
}

test('semana: com padrão claro de dias úteis, o fim de semana não entra na conta', async () => {
  const sexta17h = new Date(2026, 10, 13, 17, 0).getTime()
  const perfil = perfilComercial(sexta17h)
  const p = prever('seven_day', 40, RENOVA_SEMANA, sexta17h, [], perfil)
  expect(p.padrao).toBe(true)
  // Pela média de relógio daria cerca de 60%; contando só as horas de uso, quase nada mais é gasto até segunda
  expect((p.pctNaRenovacao ?? 0) < 45).toBe(true)
  expect(temFolga(p)).toBe(true)
  expect(textoStatus([p], sexta17h)).toBe(DENTRO_DOS_LIMITES)
  expect(textoDetalhe(p, sexta17h)).toContain('pelo seu horário habitual.')
})

test('sem padrão claro, a previsão fica pelo tempo corrido, com noite e fim de semana', async () => {
  const sexta17h = new Date(2026, 10, 13, 17, 0).getTime()
  for (const perfil of [undefined, perfilAleatorio(sexta17h), perfilComercial(sexta17h, 2)]) {
    const pesos = criarPesos(perfil, sexta17h)
    // Mesma chance na madrugada de domingo e na quarta de manhã
    expect(pesos(new Date(2026, 10, 15, 3).getTime())).toBe(pesos(new Date(2026, 10, 11, 11).getTime()))
    const p = prever('seven_day', 40, RENOVA_SEMANA, sexta17h, [], perfil)
    expect(p.padrao).toBe(false)
    expect(textoDetalhe(p, sexta17h)).toContain('na média do seu uso, sem descontar noites e fins de semana.')
  }
  // Sem perfil, igual à média de relógio: 40% em 113 horas, mais 55 horas até a renovação
  const p = prever('seven_day', 40, RENOVA_SEMANA, sexta17h, [])
  expect(Math.round(p.pctNaRenovacao ?? 0)).toBe(Math.round(40 + (40 / 113) * 55))
})

test('semana: quando esgota, esgota dentro do horário de uso', async () => {
  const quarta18h = new Date(2026, 10, 11, 18, 0).getTime()
  const p = prever('seven_day', 85, RENOVA_SEMANA, quarta18h, [], perfilComercial(quarta18h))
  expect(vaiEsgotar(p)).toBe(true)
  const fim = new Date(p.esgotaEm ?? 0)
  expect(fim.getDay()).toBe(4)
  expect(fim.getHours() >= 8 && fim.getHours() < 18).toBe(true)
  expect(textoStatus([p], quarta18h)?.startsWith('⚠ 7 dias: irá esgotar amanhã às ')).toBe(true)
  expect(textoStatus([p], quarta18h)?.endsWith(' (renova seg, 16/11 às 00:00)')).toBe(true)
  // O aviso na tela fica em português, no formato aprovado
  expect(textoAviso(p, quarta18h).startsWith('Atenção: se continuar nesse ritmo, o limite semanal irá esgotar amanhã às ')).toBe(true)
  expect(textoAviso(p, quarta18h)).toContain('Ele só renova segunda, 16/11, às 00h00.')
  expect(textoDetalhe(p, quarta18h)).toContain('Para chegar até a renovação, use até ')
})

test('semana recém-começada usa o ritmo das semanas anteriores', async () => {
  const seg00h30 = SEG_00H + 30 * MIN
  const sem = prever('seven_day', 1, RENOVA_SEMANA, seg00h30, [])
  expect(sem.ritmoPorHora).toBe(null)
  expect(textoStatus([sem], seg00h30)).toBe(DENTRO_DOS_LIMITES)
  const com = prever('seven_day', 1, RENOVA_SEMANA, seg00h30, [], undefined, 3)
  expect(com.origem).toBe('anterior')
  expect(textoStatus([com], seg00h30)?.startsWith('⚠ 7 dias: irá esgotar ')).toBe(true)
})

test('semana: dias pesados no começo pesam junto com a média das semanas anteriores', async () => {
  // Caso real: semana de quinta a quinta; na sexta às 12h30, 57% de uso depois de quinta e meia sexta pesadas,
  // enquanto as semanas anteriores ficaram em cerca de 2,1% por hora de uso
  const quinta = new Date(2026, 10, 26, 0, 0).getTime()
  const renova = quinta + 7 * DIA
  const sexta12h30 = new Date(2026, 10, 27, 12, 30).getTime()
  const perfil = perfilComercial(sexta12h30)
  const sozinha = prever('seven_day', 57, renova, sexta12h30, [], perfil)
  const comHistorico = prever('seven_day', 57, renova, sexta12h30, [], perfil, 2.1)
  expect(sozinha.origem).toBe('janela')
  expect(comHistorico.origem).toBe('misto')
  expect((comHistorico.ritmoPorHora ?? 0) < (sozinha.ritmoPorHora ?? 0)).toBe(true)
  expect((comHistorico.ritmoPorHora ?? 0) > 2.1).toBe(true)
  // O ritmo só desta janela continua separado, para entrar no histórico das próximas
  expect(comHistorico.ritmoJanela).toBe(sozinha.ritmoJanela)
  expect((comHistorico.esgotaEm ?? 0) > (sozinha.esgotaEm ?? 0)).toBe(true)
})

test('o histórico do ritmo soma as janelas que fecharam, com as antigas valendo a metade', async () => {
  const r1 = SEG_00H
  const r2 = SEG_00H + 7 * DIA
  expect(acumularHistorico(undefined, r1)).toEqual({ pct: 0, horas: 0 })
  const salvo = { resetsAt: r1, pct: 100, horas: 48, hist: { pct: 80, horas: 40 } }
  // Mesma janela: o histórico não muda
  expect(acumularHistorico(salvo, r1 + MIN)).toEqual({ pct: 80, horas: 40 })
  const hist = acumularHistorico(salvo, r2)
  expect(hist).toEqual({ pct: 140, horas: 68 })
  expect(ritmoHistorico(hist)).toBe(140 / 68)
  // Formato antigo, só com o ritmo da última janela
  expect(acumularHistorico({ resetsAt: r1, ritmo: 3 }, r2)).toEqual({ pct: 3, horas: 1 })
  expect(ritmoHistorico({ pct: 0, horas: 0 })).toBe(undefined)
})

test('com o de 5 horas ou o semanal esgotado, a linha não mostra a previsão dos outros', async () => {
  const base = { horasRestantes: 10, origem: 'janela' as const, ritmoPorHora: 5, pctNaRenovacao: 120, ritmoJanela: 5, horasJanela: 10, padrao: false }
  const cinco: Previsao = { ...base, pct: 50, kind: 'five_hour', resetsAt: QUI_14H + 4 * HORA, esgotaEm: QUI_14H + 30 * MIN }
  const semana: Previsao = { ...base, pct: 60, kind: 'seven_day', resetsAt: RENOVA_SEMANA, esgotaEm: QUI_14H + DIA }
  const semanaEsgotada: Previsao = { ...semana, pct: 100, esgotaEm: QUI_14H }
  const cincoEsgotado: Previsao = { ...cinco, pct: 100, esgotaEm: QUI_14H }
  const fableEsgotado: Previsao = { ...semana, kind: 'seven_day_overage_included', pct: 100, esgotaEm: QUI_14H }
  expect(textoStatus([cinco, semanaEsgotada], QUI_14H)).toBe('⚠ 7 dias: esgotado (renova seg, 16/11 às 00:00)')
  expect(textoStatus([cincoEsgotado, semana], QUI_14H)).toBe('⚠ 5h: esgotado (renova 18:00)')
  expect(relevantes([cincoEsgotado, semana]).map(p => p.kind)).toEqual(['five_hour'])
  // O semanal de um modelo só trava aquele modelo: os outros limites continuam na linha
  expect(textoStatus([cinco, fableEsgotado], QUI_14H)).toBe(
    '⚠ 5h: irá esgotar 14:30 (renova 18:00) | Fable: esgotado (renova seg, 16/11 às 00:00)',
  )
})

test('a linha mostra só os limites que esgotam, em ordem fixa', async () => {
  const base = { pct: 50, horasRestantes: 10, origem: 'janela' as const, ritmoPorHora: 5, pctNaRenovacao: 120, ritmoJanela: 5, horasJanela: 10, padrao: false }
  const cinco: Previsao = { ...base, kind: 'five_hour', resetsAt: QUI_14H + HORA, esgotaEm: QUI_14H + 30 * MIN }
  const semana: Previsao = {
    ...base,
    kind: 'seven_day',
    resetsAt: RENOVA_SEMANA,
    esgotaEm: new Date(2026, 10, 13, 10, 0).getTime(),
  }
  expect(textoStatus([semana, cinco], QUI_14H)).toBe(
    '⚠ 5h: irá esgotar 14:30 (renova 15:00) | ' +
      '7 dias: irá esgotar amanhã às 10:00 (renova seg, 16/11 às 00:00)',
  )
  const semanaOk: Previsao = { ...semana, esgotaEm: null, pctNaRenovacao: 70 }
  expect(textoStatus([semanaOk, cinco], QUI_14H)).toBe('⚠ 5h: irá esgotar 14:30 (renova 15:00)')
  expect(textoStatus([semanaOk], QUI_14H)).toBe(DENTRO_DOS_LIMITES)
})

test('limite já esgotado ou a menos de um minuto diz isso, sem "irá esgotar"', async () => {
  const esgotado = prever('five_hour', 100, QUI_14H + 3 * HORA, QUI_14H, [])
  expect(vaiEsgotar(esgotado)).toBe(true)
  expect(textoStatus([esgotado], QUI_14H)).toBe('⚠ 5h: esgotado (renova 17:00)')
  expect(textoAviso(esgotado, QUI_14H)).toBe('Atenção: o limite de 5 horas esgotou.\nEle só renova hoje às 17h00.')
  expect(textoDetalhe(esgotado, QUI_14H)).toContain('O limite esgotou: volta a valer na renovação.')
  const base = { pct: 99, horasRestantes: 1, origem: 'recente' as const, ritmoPorHora: 30, pctNaRenovacao: 150, ritmoJanela: 30, horasJanela: 1, padrao: false }
  const quase: Previsao = { ...base, kind: 'five_hour', resetsAt: QUI_14H + 30 * 1000, esgotaEm: QUI_14H + 20 * 1000 }
  expect(textoStatus([quase], QUI_14H)).toBe('⚠ 5h: esgotando agora (renova em instantes)')
})

test('em inglês, a linha segue o painel de uso do Claude Code', async () => {
  expect(lerIdioma('en')).toBe('en')
  expect(lerIdioma(undefined)).toBe('pt-BR')
  expect(lerIdioma('fr')).toBe('pt-BR')
  const perfil = registrarAtividade(undefined, QUI_14H)
  const pts = [
    { t: QUI_14H - 30 * MIN, p: 45 },
    { t: QUI_14H, p: 60 },
  ]
  const p = prever('five_hour', 60, QUI_14H + 3 * HORA, QUI_14H, pts, perfil)
  expect(textoStatus([p], QUI_14H, FORMATO_PADRAO, 'en')).toBe('⚠ 5hr: runs out at 3:20 PM (Resets 5:00 PM)')
  expect(textoStatus([p], QUI_14H, lerFormato('24-hour', undefined), 'en')).toBe('⚠ 5hr: runs out at 15:20 (Resets 17:00)')
  const quarta18h = new Date(2026, 10, 11, 18, 0).getTime()
  const semana = prever('seven_day', 85, RENOVA_SEMANA, quarta18h, [])
  expect(textoStatus([semana], quarta18h, FORMATO_PADRAO, 'en')?.startsWith('⚠ 7 day: runs out Thu, Nov 12 at ')).toBe(true)
  expect(textoStatus([semana], quarta18h, FORMATO_PADRAO, 'en')?.endsWith(' (Resets Mon, Nov 16 at 12:00 AM)')).toBe(true)
  expect(textoAviso(semana, quarta18h, FORMATO_PADRAO, 'en').startsWith('Heads up: at this pace, the weekly limit will run out tomorrow at ')).toBe(true)
  expect(textoAviso(semana, quarta18h, FORMATO_PADRAO, 'en')).toContain('It only resets Monday, Nov 16 at 12:00 AM.')
  expect(textoDetalhe(semana, quarta18h, FORMATO_PADRAO, 'en')).toContain('To make it to the reset, use at most ')
  const esgotado = prever('five_hour', 100, QUI_14H + 3 * HORA, QUI_14H, [])
  expect(textoStatus([esgotado], QUI_14H, FORMATO_PADRAO, 'en')).toBe('⚠ 5hr: used up (Resets 5:00 PM)')
  expect(textoStatus([], QUI_14H, FORMATO_PADRAO, 'en')).toBe(undefined)
  expect(dentroDosLimites('en')).toBe('Token usage within limits')
  expect(eDentroDosLimites('Token usage within limits') && eDentroDosLimites(DENTRO_DOS_LIMITES)).toBe(true)
  expect(nomeLimite('seven_day_overage_included', 'en')).toBe('Fable limit')
})

test('limite semanal do Fable entra pelo nome do modelo', async () => {
  expect(nomeLimite('seven_day_overage_included')).toBe('Fable')
  const quarta18h = new Date(2026, 10, 11, 18, 0).getTime()
  const p = prever('seven_day_overage_included', 85, RENOVA_SEMANA, quarta18h, [])
  expect(vaiEsgotar(p)).toBe(true)
  expect(textoStatus([p], quarta18h)?.startsWith('⚠ Fable: irá esgotar amanhã às ')).toBe(true)
  expect(textoAviso(p, quarta18h)).toContain('o limite semanal do Fable irá esgotar amanhã às ')
})

test('em português, segue o timeFormat e o timeZone do Claude Code', async () => {
  const perfil = registrarAtividade(undefined, QUI_14H)
  const pts = [
    { t: QUI_14H - 30 * MIN, p: 45 },
    { t: QUI_14H, p: 60 },
  ]
  const p = prever('five_hour', 60, QUI_14H + 3 * HORA, QUI_14H, pts, perfil)
  expect(textoStatus([p], QUI_14H, lerFormato('24-hour', 'America/Sao_Paulo'))).toBe(
    '⚠ 5h: irá esgotar 15:20 (renova 17:00)',
  )
  expect(textoStatus([p], QUI_14H, lerFormato('%H:%M', undefined))).toBe('⚠ 5h: irá esgotar 15:20 (renova 17:00)')
  // Fuso que não existe cai no fuso do sistema, como no Claude Code
  expect(textoStatus([p], QUI_14H, lerFormato('12-hour', 'Fuso/Inexistente'))?.startsWith('⚠ 5h: irá esgotar 03:20')).toBe(true)
  const utc = String(new Date(QUI_14H + 3 * HORA).getUTCHours()).padStart(2, '0')
  expect(textoStatus([p], QUI_14H, lerFormato('24-hour-utc', undefined))?.endsWith(`(renova ${utc}:00 UTC)`)).toBe(true)
})

test('o horário aprendido passa a valer: quem trabalha no sábado tem o sábado na conta', async () => {
  let perfil = perfilComercial(QUI_14H)
  for (const semana of [0, 1, 2, 3]) {
    for (const hora of [9, 10, 11]) perfil = registrarAtividade(perfil, new Date(2026, 9, 17 + semana * 7, hora, 0).getTime())
  }
  const pesos = criarPesos(perfil, QUI_14H)
  expect(pesos(new Date(2026, 10, 14, 10, 0).getTime()) > 0.8).toBe(true)
  expect(pesos(new Date(2026, 10, 14, 3, 0).getTime()) < 0.1).toBe(true)
  expect(pesos(new Date(2026, 10, 15, 10, 0).getTime()) < 0.1).toBe(true)
})

test('renovação nova descarta as leituras da janela anterior', async () => {
  const antiga = { kind: 'five_hour', resetsAt: QUI_14H - HORA, pts: [{ t: QUI_14H - 2 * HORA, p: 90 }] }
  const nova = registrarAmostra(antiga, 'five_hour', QUI_14H + 4 * HORA, QUI_14H, 5)
  expect(nova.pts.length).toBe(1)
  expect(nova.pts[0]?.p).toBe(5)
  const repetida = registrarAmostra(nova, 'five_hour', QUI_14H + 4 * HORA, QUI_14H + MIN, 5)
  expect(repetida.pts.length).toBe(1)
})
