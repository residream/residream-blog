import assert from 'node:assert/strict'
import { test } from 'node:test'
import { h } from 'hastscript'

import { addCollapse } from '../src/plugins/shiki-custom-transformers.ts'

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
