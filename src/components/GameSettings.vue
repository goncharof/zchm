<script setup lang="ts">
// Окно «Настройки игры»: правила, которые стол выбирает сам (RULE_OPTIONS), и переключатели партии. Настройки — часть
// состояния партии: сохраняются вместе с ней, в комнате одни на всех, меняет их хозяин.
import { computed } from 'vue'
import { RULE_OPTIONS, ruleOn } from '@/engine/rules'
import { useGameStore } from '@/stores/game'

const store = useGameStore()
/** в комнате настройки меняет хозяин — остальные видят, по каким правилам идёт игра */
const canEdit = computed(() => !store.online || !!store.room?.me.isHost)
const on = (id: (typeof RULE_OPTIONS)[number]['id']) => ruleOn(store.game?.rules, id)
</script>

<template>
  <p class="small muted">Действуют сразу и сохраняются вместе с партией{{ store.online ? ' — одни на всю комнату' : '' }}.</p>
  <h4 class="settings-h">Правила</h4>
  <div v-for="o in RULE_OPTIONS" :key="o.id" class="setting">
    <label class="switch-row"><input type="checkbox" class="switch" :checked="on(o.id)" :disabled="!canEdit" @change="store.setRule(o.id, !on(o.id))" /> {{ o.title }}</label>
    <p class="small muted">{{ o.text }}</p>
  </div>
  <h4 class="settings-h">Партия</h4>
  <div class="setting">
    <label class="switch-row"><input type="checkbox" class="switch" :checked="!!store.game?.allowDuplicateClasses" :disabled="!canEdit" @change="store.setAllowDuplicateClasses(!store.game?.allowDuplicateClasses)" /> Герои одного класса в команде</label>
    <p class="small muted">Выключено — в одной команде классы не повторяются; погибшего можно заменить героем того же класса.</p>
  </div>
  <div v-if="!store.online" class="setting">
    <label class="switch-row"><input type="checkbox" class="switch" :checked="!!store.game?.gmMode" @change="store.toggleGm()" /> Режим ведущего</label>
    <p class="small muted">Игру ведёт живой ведущий: текст параграфов скрыт от игроков, у ведущего — книга как есть и ручные инструменты.</p>
  </div>
  <p v-if="!canEdit" class="small muted">Настройки меняет хозяин комнаты.</p>
</template>
