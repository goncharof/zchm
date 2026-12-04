<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import { Check, Undo2 } from 'lucide-vue-next'
import { gameData, idx } from '@/data'
import type { ShopKind } from '@/engine/model'
import { heroDefense } from '@/engine/character'
import { classGearRule, lastReceipt, ownedOf, shopFit, type ShopFit } from '@/engine/shop'
import { SERVICES } from '@/engine/world'
import { REST_COST_PER_DAY } from '@/engine/rules'
import { useGameStore } from '@/stores/game'
import { CLASS_GENITIVE, HAND_NAMES, attacksStr, classArt, pct } from '@/ui/format'
import HeroSheet from '@/components/HeroSheet.vue'
import HintTip from '@/components/HintTip.vue'

const store = useGameStore()
type Tab = 'weapons' | 'armor' | 'items' | 'sell' | 'tavern'
const tab = ref<Tab>('weapons')
const mine = computed(() => store.heroes.filter((h) => store.canControl(h.uid)))
const buyerUid = ref(mine.value[0]?.uid ?? '')
const buyer = computed(() => mine.value.find((h) => h.uid === buyerUid.value) ?? mine.value[0])
const cls = computed(() => (buyer.value ? idx.cls(buyer.value.classId) : null))
const services = computed(() => (store.location ? SERVICES[store.location.id] ?? [] : []))
const allowed = computed(() => !!store.game && (store.game.day === 1 || services.value.includes('shop') || store.game.gmMode))
const tavern = computed(() => !!store.game && (services.value.includes('tavern') || store.game.gmMode))
const restDays = ref(1)
const STACKS = ['strela', 'elfiyskaya-strela', 'drotik']

/** Товар на прилавке: общая строка для оружия, доспехов и вещей */
interface Good {
  kind: ShopKind
  id: string
  name: string
  price: number
  /** свойства товара плашками: «метательное», «меткость +3» */
  tags: string[]
  /** колонки широкого экрана */
  cols: string[]
  /** то же одной строкой под названием — для телефона */
  meta: string
  /** стрелы и дротики: берут десятками, «Купить ещё» не пишем */
  stack?: boolean
}
const SHELVES: Record<'weapons' | 'armor' | 'items', { head: string[]; colClass: string[]; goods: Good[] }> = {
  weapons: {
    head: ['Оружие', 'Атаки (к6)', 'Рука'], colClass: ['', 'small'],
    goods: gameData.weapons.filter((w) => w.price > 0).map((w) => ({
      kind: 'weapon', id: w.id, name: w.name, price: w.price, stack: STACKS.includes(w.id),
      tags: [w.ranged ? 'метательное' : '', w.throwable ? 'можно метать' : '', w.accuracyBonus ? `меткость +${w.accuracyBonus}` : ''].filter(Boolean),
      cols: [attacksStr(w.attacks), w.hand ? HAND_NAMES[w.hand] : ''],
      meta: [w.attacks ? `атаки ${attacksStr(w.attacks)}` : '', w.hand ? HAND_NAMES[w.hand] : ''].filter(Boolean).join(' · '),
    })),
  },
  armor: {
    head: ['Доспех', 'Защита'], colClass: [''],
    goods: gameData.armor.filter((a) => a.price > 0).map((a) => {
      const gives = a.defense ? String(a.defense) : a.defenseBonus ? `+${a.defenseBonus}` : a.strengthBonus ? `сила +${a.strengthBonus}` : ''
      return { kind: 'armor', id: a.id, name: a.name, price: a.price, tags: [], cols: [gives], meta: a.strengthBonus ? gives : `защита ${gives || '—'}` }
    }),
  },
  items: {
    head: ['Вещь', 'Описание'], colClass: ['small muted'],
    goods: gameData.items.map((i) => ({ kind: 'item', id: i.id, name: i.name, price: i.price, tags: [], cols: [i.description], meta: i.description })),
  },
}
const shelf = computed(() => (tab.value === 'weapons' || tab.value === 'armor' || tab.value === 'items' ? SHELVES[tab.value] : null))

interface Row extends Good {
  key: string
  fit: ShopFit
  have: { worn: number; bag: number }
  /** покупку ещё можно вернуть за полную цену */
  refund: boolean
}
/** Полка для покупателя: что ему годится — сверху, чужое для класса — ниже под своей строкой */
const groups = computed(() => {
  const b = buyer.value, g = store.game
  if (!shelf.value) return []
  const rows: Row[] = shelf.value.goods.map((x) => ({
    ...x, key: `${b?.uid}:${x.kind}:${x.id}`,
    fit: b ? shopFit(b, x.kind, x.id, idx) : { ok: true },
    have: b ? ownedOf(b, x.kind, x.id) : { worn: 0, bag: 0 },
    refund: !!(b && g && lastReceipt(g, b.uid, x.kind, x.id)),
  }))
  const unfit = rows.filter((r) => !r.fit.ok)
  const whose = (b && CLASS_GENITIVE[b.classId]) || 'этого класса'
  return [{ title: '', rows: rows.filter((r) => r.fit.ok) }, { title: `Не для ${whose} — купить можно, чтобы передать другому`, rows: unfit }].filter((x) => x.rows.length)
})
const count = (n: number) => (n > 1 ? ` ×${n}` : '')
/** сколько монет покупателю не хватает на товар (0 — хватает) */
const short = (price: number) => Math.max(0, price - (buyer.value?.money ?? 0))

/** Строки, где покупка идёт ('wait') или только что прошла (число — сколько купили): кнопка секунду показывает
 *  «Куплено» и второе нажатие не принимает — двойной щелчок не покупает вторую кольчугу */
const bought = reactive<Record<string, number | 'wait'>>({})
const said = ref('')
async function buy(r: Row, qty = 1) {
  const b = buyer.value
  if (!b || bought[r.key]) return
  bought[r.key] = 'wait'
  if (!(await store.buyItem(b.uid, r.kind, r.id, qty))) { delete bought[r.key]; return }
  bought[r.key] = qty
  said.value = `Куплено: ${r.name}${count(qty)}`
  setTimeout(() => { delete bought[r.key] }, 1100)
}
async function refund(r: Row) {
  const b = buyer.value
  if (!b) return
  delete bought[r.key]
  if (await store.refundItem(b.uid, r.kind, r.id)) said.value = `Возвращено: ${r.name}`
}
/** монеты покупателя вздрагивают, когда меняются: видно, что сделка прошла */
const paid = ref('')
watch(() => mine.value.map((h) => `${h.uid}=${h.money}`), (now, was) => {
  const changed = now.find((x) => !was.includes(x))?.split('=')[0]
  if (!changed) return
  paid.value = ''
  requestAnimationFrame(() => { paid.value = changed })
})
</script>

<template>
  <h1>Лавка и трактир</h1>
  <div class="card">
    <!-- покупатель — плашкой с портретом и монетами: одно касание вместо выпадающего списка -->
    <div v-if="mine.length && tab !== 'sell' && tab !== 'tavern'" class="buyers" role="group" aria-label="Покупатель">
      <span class="small muted">Покупает</span>
      <button v-for="h in mine" :key="h.uid" :class="{ active: buyer?.uid === h.uid }" :aria-pressed="buyer?.uid === h.uid" @click="buyerUid = h.uid"><img :src="classArt(h.classId)" alt="" /><span>{{ h.name }}</span><b :class="{ paid: paid === h.uid }">{{ h.money }} м</b></button>
    </div>
    <div v-if="!store.heroes.length" class="empty">Сначала соберите партию.<router-link class="btn small" to="/party">К партии</router-link></div>
    <p v-else-if="!allowed" class="muted">Лавки здесь нет. ХАУСРУЛ: торговля доступна в городах и крепостях (Золотой город, Крепость рыцарей, Замок жрецов, Крепость последней надежды, Брошенный город, Северный форт), а также перед началом пути. Ведущий может включить режим ведущего и разрешить торговлю.</p>
    <div class="tabs" style="margin-top:.5rem">
      <button :class="{ active: tab === 'weapons' }" @click="tab = 'weapons'">Оружие</button>
      <button :class="{ active: tab === 'armor' }" @click="tab = 'armor'">Доспехи</button>
      <button :class="{ active: tab === 'items' }" @click="tab = 'items'">Вещи</button>
      <button :class="{ active: tab === 'sell' }" @click="tab = 'sell'">Продать</button>
      <button :class="{ active: tab === 'tavern' }" @click="tab = 'tavern'">Трактир</button>
    </div>

    <template v-if="shelf && allowed">
      <!-- что герою можно носить — словами правила его класса, а не только пометками в строках -->
      <p v-if="buyer && cls && tab !== 'items'" class="shop-rule">
        <template v-if="tab === 'weapons'"><b>{{ buyer.name }} — {{ cls.name.toLowerCase() }}:</b> {{ classGearRule(cls) }}.</template>
        <template v-else><b>{{ buyer.name }}:</b> защита сейчас {{ heroDefense(buyer, idx) }}. Доспех, щит, шлем и рукавицы годятся любому классу.</template>
        <HintTip label="Как покупать">Купленное герой надевает сам, если место свободно: оружие — в пустую руку, доспех — если он лучше надетого. Остальное ложится в мешок; надеть или сменить — в «Партии». Купили не то — «Вернуть»: лавочник отдаст полную цену, пока партия не ушла.</HintTip>
      </p>
      <table class="list shop">
        <thead><tr><th>{{ shelf.head[0] }}</th><th v-for="h in shelf.head.slice(1)" :key="h" class="wide-only">{{ h }}</th><th class="wide-only">Цена</th><th></th></tr></thead>
        <tbody>
          <template v-for="g in groups" :key="g.title">
            <tr v-if="g.title" class="shop-divider"><td :colspan="shelf.head.length + 2">{{ g.title }}</td></tr>
            <tr v-for="r in g.rows" :key="r.id" :class="{ unfit: !r.fit.ok }">
              <td>
                <b>{{ r.name }}</b>
                <span v-for="t in r.tags" :key="t" class="badge">{{ t }}</span>
                <span v-if="r.have.worn" class="badge ok">{{ r.kind === 'weapon' ? 'в руке' : 'надето' }}{{ count(r.have.worn) }}</span>
                <span v-if="r.have.bag" class="badge have">в мешке{{ count(r.have.bag) }}</span>
                <span v-if="r.fit.warn" class="badge warn">{{ r.fit.warn }}</span>
                <div v-if="r.meta" class="shop-meta">{{ r.meta }}</div>
              </td>
              <td v-for="(c, i) in r.cols" :key="i" class="wide-only" :class="shelf.colClass[i]">{{ c }}</td>
              <td class="wide-only price">{{ r.price }} м</td>
              <td>
                <div class="shop-price">{{ r.price }} м</div>
                <div class="shop-actions" :class="{ stack: r.stack }">
                  <!-- не хватает монет — кнопка говорит, сколько: неактивная «Купить» ничего не объясняла -->
                  <button class="small buy" :class="{ bought: bought[r.key] === 1, short: !bought[r.key] && short(r.price) }" :disabled="!bought[r.key] && (!buyer || buyer.money < r.price)" @click="buy(r)">
                    <template v-if="bought[r.key] === 1"><Check :size="14" aria-hidden="true" /><span class="lbl">Куплено</span></template>
                    <template v-else-if="!bought[r.key] && short(r.price)"><span>Не хватает</span><span>{{ short(r.price) }} м</span></template>
                    <template v-else>{{ !r.stack && r.have.worn + r.have.bag ? 'Купить ещё' : 'Купить' }}</template>
                  </button>
                  <button v-if="r.stack" class="small" :class="{ bought: bought[r.key] === 10 }" :disabled="!bought[r.key] && (!buyer || buyer.money < r.price * 10)" :title="short(r.price * 10) ? `Не хватает ${short(r.price * 10)} м` : ''" @click="buy(r, 10)"><Check v-if="bought[r.key] === 10" :size="14" aria-hidden="true" />×10</button>
                  <button v-if="r.refund" class="small ghost refund" title="Вернуть последнюю покупку: лавочник отдаст полную цену" @click="refund(r)"><Undo2 :size="14" aria-hidden="true" />Вернуть</button>
                </div>
              </td>
            </tr>
          </template>
        </tbody>
      </table>
      <span class="sr-only" role="status">{{ said }}</span>
    </template>
    <div v-if="tab === 'tavern'">
      <p v-if="!tavern" class="muted">Трактира здесь нет.</p>
      <template v-else>
        <p>Сутки отдыха: {{ REST_COST_PER_DAY }} монеты с каждого, +5 жизней и +5 маны (не выше максимума).</p>
        <div class="row"><label>Суток</label><input type="number" min="1" max="30" v-model.number="restDays" /><button class="primary" @click="store.restAll(restDays)">Отдохнуть</button></div>
        <div style="margin-top:.7rem">
          <div v-for="h in store.heroes" :key="h.uid" class="hero-row" :class="{ 'hero-down': h.status.dead }">
            <img :src="classArt(h.classId)" alt="" class="portrait small-portrait" />
            <div class="hero-row-name">{{ h.name }}<span>{{ idx.cls(h.classId).name }} {{ h.level }} ур.</span></div>
            <div class="hero-row-side">{{ h.money }} м</div>
            <div class="vitals">
              <div class="vital" title="Жизни"><span><i class="ic-life">♥</i> {{ h.lives }}/{{ h.maxLives }}</span><div class="bar" :class="{ danger: h.lives * 3 <= h.maxLives }"><i :style="{ width: pct(Math.max(0, h.lives), h.maxLives) }" /></div></div>
              <div v-if="h.maxMana" class="vital" title="Мана"><span><i class="ic-mana">✦</i> {{ h.mana }}/{{ h.maxMana }}</span><div class="bar mana"><i :style="{ width: pct(h.mana, h.maxMana) }" /></div></div>
            </div>
          </div>
        </div>
      </template>
    </div>
  </div>
  <template v-if="tab === 'sell' && allowed">
    <p class="small muted">ХАУСРУЛ: продажа за половину цены. Только что купленное лавочник берёт назад за полную — кнопкой «Вернуть» в списке товаров.</p>
    <HeroSheet v-for="h in mine" :key="h.uid" :hero="h" shop />
  </template>
</template>
