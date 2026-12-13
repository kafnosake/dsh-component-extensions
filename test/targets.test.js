import assert from 'node:assert/strict'
import test from 'node:test'
import { resolveEntry } from '../src/targets.js'

const owner = '@demo/photography'
const entry = (id, label, module = owner) => ({ module, options: { id, label } })
const context = (slot, ...rows) => ({
  slots: { entriesOfSlot: key => key === slot ? rows : [] },
})

// Minimal DSH DOM surface. A click can originate in a nested SVG path.
function control({ tab, aria, item, icon, editable = false, row } = {}) {
  const anchor = ([slot, name]) => ({
    getAttribute: key => key === 'data-plugin' ? name : null,
    parentElement: { getAttribute: key => key === 'data-slot' ? slot : null },
  })
  const button = {
    matches: selector => tab !== undefined && selector.includes('[data-conversation-tabs]'),
    getAttribute: key => key === 'aria-label' ? aria : null,
    get textContent() {
      assert.notEqual(tab, undefined, 'never inspect arbitrary button or conversation text')
      return tab
    },
    closest: selector => selector.includes('data-slot-item') ? row ?? (item && anchor(item)) : null,
    querySelector: selector => icon && selector.includes('sidebar.panellist') ? anchor(['sidebar.panellist', icon]) : null,
  }
  return {
    closest(selector) {
      if (selector.startsWith('button')) return button
      return editable && selector.includes('contenteditable') ? this : null
    },
  }
}

test('uses the current locale and the full tab label without relying on tab order', () => {
  let caption = '画廊'
  const ctx = context('conversation.view', entry('photos', () => caption))
  assert.deepEqual(resolveEntry(ctx, control({ tab: ' 画廊 ' })), {
    module: owner, slot: 'conversation.view', id: 'photos', label: '画廊',
  })
  caption = 'My photo gallery'
  assert.equal(resolveEntry(ctx, control({ tab: '画廊' })), null)
  assert.equal(resolveEntry(ctx, control({ tab: 'My photo…' })), null)
  assert.equal(resolveEntry(ctx, control({ tab: 'My photo…', aria: caption })).label, caption)
})

test('does not guess from the diagnostic name, ambiguous captions, or a native tab', () => {
  const target = control({ tab: 'Gallery' })
  const native = entry('other', 'Gallery', '@deepseek-ai/dsh-client-ui-foo')
  const resolve = (...rows) => resolveEntry(context('conversation.view', ...rows), target)
  assert.equal(resolve(native), null)
  assert.equal(resolve(native, entry('photos', 'Gallery')), null)
  assert.equal(resolve({ registrant: owner, options: { id: 'photos', label: 'Gallery' } }), null)
  assert.equal(resolve(entry('photos', () => { throw Error('unloading') })), null)
})

test('uses the winning registration, tracks unload, and tolerates an entries-only registry', () => {
  const target = control({ tab: 'Gallery' })
  const row = entry('photos', 'Gallery')
  const ctx = context('conversation.view', row)
  ctx.slots.entries = () => [row, entry('photos', 'Gallery', 'another-package')]
  assert.equal(resolveEntry(ctx, target).module, owner)
  ctx.slots.entriesOfSlot = () => []
  assert.equal(resolveEntry(ctx, target), null)
  delete ctx.slots.entriesOfSlot
  assert.equal(resolveEntry(ctx, target), null)
  ctx.slots.entries = () => [row]
  assert.equal(resolveEntry(ctx, target).module, owner)
})

test('resolves an action only in an allowed slot with one matching package registration', () => {
  for (const slot of ['conversation.input.left', 'conversation.input.right', 'conversation.session.header.actions', 'sidebar.footer.action']) {
    const target = control({ item: [slot, owner] })
    const ctx = context(slot, entry('photos'), entry('other', 'Other', 'another-package'))
    assert.deepEqual(resolveEntry(ctx, target), { module: owner, slot, id: 'photos', label: 'photos' })
    assert.equal(resolveEntry(context(slot, entry('a'), entry('b')), target), null)
    assert.equal(resolveEntry(ctx, control({ item: [slot, owner], editable: true })), null)
  }
  const slot = 'conversation.view'
  assert.equal(resolveEntry(context(slot, entry('photos')), control({ item: [slot, owner] })), null)
})

test('requires a matching panel icon module and sidebar label', () => {
  const ctx = context('sidebar.panellist', entry('photos', 'Images'))
  assert.equal(resolveEntry(ctx, control({ aria: 'Images', icon: owner })).id, 'photos')
  assert.equal(resolveEntry(ctx, control({ aria: 'Images', icon: 'another-package' })), null)
  assert.equal(resolveEntry(ctx, control({ aria: 'Images' })), null)
  assert.equal(resolveEntry(ctx, control({ aria: 'Other', icon: owner })), null)
  assert.equal(resolveEntry(ctx, null), null)
})

test('distinguishes multiple buttons from one plugin only for a complete DSH list', () => {
  const slot = 'conversation.input.right'
  const studio = entry('studio')
  studio.options.order = 20
  const ctx = context(slot, studio, entry('provider'), entry('other', 'Other', 'another-package'))
  const parent = {
    getAttribute: key => key === 'data-slot' ? slot : null,
    querySelectorAll: () => rows,
  }
  const rows = [owner, 'another-package', owner].map(name => ({
    parentElement: parent,
    hasAttribute: () => false,
    getAttribute: key => key === 'data-plugin' ? name : null,
  }))
  const button = control({ row:rows[2] })
  assert.equal(resolveEntry(ctx, button).id, 'studio')
  const named = resolveEntry(ctx, control({ row:rows[2], aria:'打开图像工作台' }))
  assert.equal(named.id, 'studio')
  assert.equal(named.label, '打开图像工作台')
  assert.equal(resolveEntry(ctx, control({ row:rows[0] })).id, 'provider')
  rows[1].hasAttribute = () => true
  assert.equal(resolveEntry(ctx, button), null)
  rows[1].hasAttribute = () => false
  rows.unshift(rows.pop())
  assert.equal(resolveEntry(ctx, button), null)
  rows.pop()
  assert.equal(resolveEntry(ctx, button), null)
})
