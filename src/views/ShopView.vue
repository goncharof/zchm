<script setup lang="ts">
import { computed, ref } from 'vue'
import { gameData, idx } from '@/data'
import { canUseWeapon } from '@/engine/character'
import { SERVICES } from '@/engine/world'
import { REST_COST_PER_DAY } from '@/engine/rules'
import { useGameStore } from '@/stores/game'
import { HAND_NAMES, attacksStr, classArt } from '@/ui/format'
import HeroSheet from '@/components/HeroSheet.vue'

const store = useGameStore()
const tab = ref<'weapons' | 'armor' | 'items' | 'sell' | 'tavern'>('weapons')
const mine = computed(() => store.heroes.filter((h) => store.canControl(h.uid)))
const buyerUid = ref(mine.value[0]?.uid ?? '')
const buyer = computed(() => mine.value.find((h) => h.uid === buyerUid.value) ?? mine.value[0])
const services = computed(() => (store.location ? SERVICES[store.location.id] ?? [] : []))
const allowed = computed(() => !!store.game && (store.game.day === 1 || services.value.includes('shop') || store.game.gmMode))
const tavern = computed(() => !!store.game && (services.value.includes('tavern') || store.game.gmMode))
const restDays = ref(1)
const weapons = computed(() => gameData.weapons.filter((w) => w.price > 0))

function buy(kind: 'weapon' | 'armor' | 'item', ref_: string, qty = 1) {
  if (!buyer.value) return
  try { store.buyItem(buyer.value.uid, kind, ref_, qty) } catch (e) { store.say((e as Error).message) }
}
const STACKS = ['strela', 'elfiyskaya-strela', 'drotik']
function usable(wId: string) {
  return buyer.value ? canUseWeapon(idx.cls(buyer.value.classId), idx.weapon(wId)) : true
}
</script>

<template>
  <h1>Лавка и трактир</h1>
  <div class="card">
    <!-- покупатель — плашкой с портретом и монетами: одно касание вместо выпадающего списка -->
    <div v-if="mine.length && tab !== 'sell' && tab !== 'tavern'" class="buyers" role="group" aria-label="Покупатель">
      <span class="small muted">Покупает</span>
      <button v-for="h in mine" :key="h.uid" :class="{ active: buyer?.uid === h.uid }" :aria-pressed="buyer?.uid === h.uid" @click="buyerUid = h.uid"><img :src="classArt(h.classId)" alt="" /><span>{{ h.name }}</span><b>{{ h.money }} м</b></button>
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

    <table v-if="tab === 'weapons' && allowed" class="list shop">
      <thead><tr><th>Оружие</th><th class="wide-only">Атаки (к6)</th><th class="wide-only">Рука</th><th class="wide-only">Цена</th><th></th></tr></thead>
      <tbody>
        <tr v-for="w in weapons" :key="w.id" :class="{ muted: !usable(w.id) }">
          <td><b>{{ w.name }}</b> <span v-if="w.ranged" class="badge">метательное</span><span v-if="w.throwable" class="badge">можно метать</span><span v-if="w.accuracyBonus" class="badge">меткость +{{ w.accuracyBonus }}</span><span v-if="!usable(w.id)" class="badge">не для класса</span>
            <div class="shop-meta">атаки {{ attacksStr(w.attacks) }}{{ w.hand ? ` · ${HAND_NAMES[w.hand]}` : '' }} · <b>{{ w.price }} м</b></div></td>
          <td class="wide-only">{{ attacksStr(w.attacks) }}</td><td class="wide-only small">{{ w.hand ? HAND_NAMES[w.hand] : '' }}</td><td class="wide-only price">{{ w.price }} м</td>
          <td><button class="small" :disabled="!buyer || buyer.money < w.price" :title="usable(w.id) ? '' : 'Класс не может этим пользоваться, но купить можно'" @click="buy('weapon', w.id)">Купить</button><button v-if="STACKS.includes(w.id)" class="small" :disabled="!buyer || buyer.money < w.price * 10" @click="buy('weapon', w.id, 10)">×10</button></td>
        </tr>
      </tbody>
    </table>
    <table v-if="tab === 'armor' && allowed" class="list shop">
      <thead><tr><th>Доспех</th><th class="wide-only">Защита</th><th class="wide-only">Цена</th><th></th></tr></thead>
      <tbody>
        <tr v-for="a in gameData.armor.filter(x => x.price > 0)" :key="a.id">
          <td><b>{{ a.name }}</b><div class="shop-meta">защита {{ a.defense ?? (a.defenseBonus ? `+${a.defenseBonus}` : a.strengthBonus ? `сила +${a.strengthBonus}` : '—') }} · <b>{{ a.price }} м</b></div></td>
          <td class="wide-only">{{ a.defense ?? (a.defenseBonus ? `+${a.defenseBonus}` : a.strengthBonus ? `сила +${a.strengthBonus}` : '') }}</td><td class="wide-only price">{{ a.price }} м</td>
          <td><button class="small" :disabled="!buyer || buyer.money < a.price" @click="buy('armor', a.id)">Купить</button></td>
        </tr>
      </tbody>
    </table>
    <table v-if="tab === 'items' && allowed" class="list shop">
      <thead><tr><th>Вещь</th><th class="wide-only">Описание</th><th class="wide-only">Цена</th><th></th></tr></thead>
      <tbody>
        <tr v-for="i in gameData.items" :key="i.id">
          <td><b>{{ i.name }}</b><div class="shop-meta"><b>{{ i.price }} м</b> · {{ i.description }}</div></td>
          <td class="wide-only small muted">{{ i.description }}</td><td class="wide-only price">{{ i.price }} м</td>
          <td><button class="small" :disabled="!buyer || buyer.money < i.price" @click="buy('item', i.id)">Купить</button></td>
        </tr>
      </tbody>
    </table>
    <div v-if="tab === 'tavern'">
      <p v-if="!tavern" class="muted">Трактира здесь нет.</p>
      <template v-else>
        <p>Сутки отдыха: {{ REST_COST_PER_DAY }} монеты с каждого, +5 жизней и +5 маны (не выше максимума).</p>
        <div class="row"><label>Суток</label><input type="number" min="1" max="30" v-model.number="restDays" /><button class="primary" @click="store.restAll(restDays)">Отдохнуть</button></div>
      </template>
    </div>
  </div>
  <template v-if="tab === 'sell' && allowed">
    <p class="small muted">ХАУСРУЛ: продажа за половину цены.</p>
    <HeroSheet v-for="h in mine" :key="h.uid" :hero="h" shop />
  </template>
</template>
