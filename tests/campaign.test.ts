// Прогон кампании целиком ботом (tools/qa/campaign.ts): партия от быстрого старта идёт по карте и планам локаций,
// дерётся, отдыхает и покупает — и доходит до конца игры без сбоев кода, сломанных реплик ведущего и тупиков.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { idx } from '@/data'
import { seededRng, setRng } from '@/engine/dice'
import { POLICIES, campaignReport, playCampaign, type CampaignResult } from '../tools/qa/campaign'
import { enablePlans } from './plans-on'

beforeAll(enablePlans)
afterAll(() => { idx.planById.clear(); setRng(seededRng(1)) })

describe('прогон кампании ботом', () => {
  const results: CampaignResult[] = []
  for (const policy of POLICIES) {
    // на своём компьютере партия идёт десятки миллисекунд; на машинах GitHub Actions — в разы дольше
    it(`${policy}: партии кончаются победой, гибелью или отступлением — без сбоев и тупиков`, { timeout: 120_000 }, () => {
      for (const seed of [1, 2, 3, 4, 5]) {
        const r = playCampaign(seed, policy)
        results.push(r)
        expect(r.issues, `${policy} #${seed}`).toEqual([])
        expect(['victory', 'wiped', 'gaveup'], `${policy} #${seed}: ${r.outcome} на ${r.where}, день ${r.day}`).toContain(r.outcome)
      }
    })
  }

  it('партия по тому же семени повторяется', { timeout: 60_000 }, () => {
    const a = playCampaign(11, 'explorer'), b = playCampaign(11, 'explorer')
    expect([b.outcome, b.day, b.steps, b.where, b.levels, b.fights.length]).toEqual([a.outcome, a.day, a.steps, a.where, a.levels, a.fights.length])
  })

  it('с первого дня в Замок Чёрного мага не пройти: стражей надо победить', { timeout: 60_000 }, () => {
    for (const seed of [21, 22, 23, 24]) {
      const r = playCampaign(seed, 'rusher')
      expect(r.outcome, `#${seed}`).not.toBe('victory')
      expect(r.rooms['zamok-chernogo-maga'] ?? 0, `#${seed}`).toBeLessThan(13)
    }
  })

  it('отчёт называет исходы и места гибели', () => {
    const text = campaignReport(results)
    expect(text).toMatch(/# Прогон кампании ботом/)
    expect(text).toMatch(/\| Исследователь \| 5 \|/)
    expect(text).not.toMatch(/undefined|NaN/)
  })
})
