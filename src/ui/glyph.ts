import type { Component } from 'vue'
import { BowArrow, Compass, Dices, DoorOpen, Eye, KeyRound, Scroll, Swords, ThumbsDown, ThumbsUp } from 'lucide-vue-next'

/**
 * Значок вместо эмодзи в начале подписи. Цветные эмодзи спорят с оформлением (гравюры, камень, пергамент), а подписи
 * кнопок ведущего приходят с сервера текстом — поэтому текст не меняется, меняется отрисовка.
 */
const GLYPHS: [string, Component][] = [
  ['⚔', Swords], ['🏹', BowArrow], ['🎲', Dices], ['🗝', KeyRound], ['🚪', DoorOpen],
  ['📜', Scroll], ['👍', ThumbsUp], ['👎', ThumbsDown], ['👁', Eye], ['🧭', Compass],
]

export function glyph(label: string): { icon: Component | null; text: string } {
  for (const [emoji, icon] of GLYPHS) {
    // за эмодзи может стоять селектор начертания U+FE0F
    if (label.startsWith(emoji)) return { icon, text: label.slice(emoji.length).replace(/^️?\s*/, '') }
  }
  return { icon: null, text: label }
}
