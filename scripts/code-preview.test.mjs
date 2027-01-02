import assert from 'node:assert/strict'
import { test } from 'node:test'
import { h } from 'hastscript'

import { addCollapse, updateStyle } from '../src/plugins/shiki-custom-transformers.ts'

test('code focus follows the scroller without introducing a second tab stop', () => {
  for (const [name, value] of [
    ['tabindex', '0'],
    ['tabIndex', -1],
    ['tabIndex', undefined]
  ]) {
    const outer = h('pre', h('code', 'example'))
    if (value !== undefined) outer.properties[name] = value
    updateStyle().pre(outer)
    assert.equal(outer.children[0].tagName, 'pre')
    assert.equal(outer.children[0].properties[name], value)
    assert.equal(outer.properties[name], undefined)
  }
})

function highlight(count) {
  const lines = Array.from({ length: count }, (_, i) =>
    h('span.line', i % 7 ? [h('span', 'line ' + i)] : [])
  )
  const code = h(
    'code',
    lines.flatMap((line, i) => (i ? ['\n', line] : [line]))
  )
  const original = [...code.children]
  addCollapse(15).code.call({ lines }, code)
  return { original, children: code.children }
}

test('only short code with a visible last line can reserve its offscreen height', () => {
  for (const n of [1, 8, 15, 16]) {
    const lines = Array.from({ length: n }, () => h('span.line', 'x'))
    for (const blank of [false, true]) {
      const tokens = lines.map((_, i) => (blank && i === n - 1 ? [] : [{ content: 'x' }]))
      const pre = h('pre', h('code', lines))
      const block = h('div', [h('span.title', 'Title'), pre])
      addCollapse(15).pre.call({ lines, tokens }, block)
      assert.equal(pre.properties['data-code-lines'], !blank && n <= 15 ? n : undefined)
      assert.equal(block.children[0].properties['data-code-lines'], undefined)
    }
  }
})

test('short code examples keep the original inline structure', () => {
  for (const count of [1, 15, 16, 63]) {
    const { children, original } = highlight(count)
    assert.deepEqual(children, original)
  }
})

test('collapsible code keeps every highlighted line and newline in order', () => {
  for (const count of [64, 111, 112, 352]) {
    const { children, original } = highlight(count)
    const preview = children.slice(0, 30)
    const groups = children.slice(30)
    assert.deepEqual(preview, original.slice(0, 30))
    let seen = 15
    for (const group of groups) {
      const size = group.children.filter((child) => child.type === 'element').length
      assert.equal(group.properties.dataStart, seen)
      assert.equal(group.properties.dataLines, size)
      assert.ok(size > 0 && size <= 48)
      assert.equal(group.children[0].type, 'element')
      seen += size
    }
    assert.equal(seen, count)
    assert.deepEqual([...preview, ...groups.flatMap((g) => g.children)], original)
  }
})
