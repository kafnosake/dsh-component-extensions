// Only inspect entry controls. A plugin may also render whole conversations,
// editors or tool results inside data-plugin anchors.
const actionSlots = new Set([
  'conversation.session.header.actions',
  'conversation.session.header.utilities',
  'conversation.input.left',
  'conversation.input.right',
  'conversation.input.dock',
  'conversation.composer.dock',
  'sidebar.footer.action',
])

const panelIcon = '[data-slot-factory="sidebar.panel.icon"] [data-slot="sidebar.panellist"] > [data-slot-item][data-plugin]'
const clean = value => typeof value === 'string' ? value.trim().replace(/\s+/gu, ' ').normalize('NFC') : ''

function labelOf(entry) {
  const { label, id } = entry.options
  // The host resolves label thunks again when the locale changes.
  return clean((typeof label === 'function' ? label() : label) ?? id)
}

function pick(ctx, slot, owner, label, anchor) {
  const slots = ctx.slots
  const entries = slots.entriesOfSlot?.(slot) ?? slots.entries(slot)
  const matches = entries.filter(entry =>
    (owner === null || entry.module === owner) && (!label || labelOf(entry) === label))
  let entry = matches[0]
  if (matches.length !== 1) {
    // DSH's list renderer emits one anchor per winning registration, sorted
    // stably by order. Verify the whole list before distinguishing siblings
    // from one module. Never apply positional matching to tabs or partial lists.
    if (!anchor || matches.length < 2 || !slots.entriesOfSlot) return null
    const nodes = [...anchor.parentElement.querySelectorAll(':scope > [data-slot-item], :scope > [data-slot-error]')]
    const rows = [...entries].sort((a, b) => (a.options.order ?? 0) - (b.options.order ?? 0))
    if (nodes.length !== rows.length || nodes.some((el, i) =>
      el.hasAttribute('data-slot-error') || el.getAttribute('data-plugin') !== (rows[i].module ?? '')
    )) return null
    entry = rows[nodes.indexOf(anchor)]
    if (!matches.includes(entry)) return null
  }
  const { module, options: { id } } = entry
  // A diagnostic registrant or translated caption is never a package name.
  if (!clean(module) || module.startsWith('@deepseek-ai/') || !clean(id)) return null
  return { module, slot, id, label: labelOf(entry) || id }
}

function tabLabel(button) {
  // DSH applies CSS ellipsis, so textContent normally contains the full name.
  // If a host really shortened it, require an explicit full name.
  const text = clean(button.textContent)
  if (text && !/(?:…|\.{3})$/u.test(text)) return text
  return clean(button.getAttribute('aria-label')) || clean(button.getAttribute('title'))
}

/** Resolve a clicked DSH entry to its active registration, or leave the click alone. */
export function resolveEntry(ctx, target) {
  if (!ctx?.slots || typeof target?.closest !== 'function') return null
  if (target.closest('input, textarea, select, [contenteditable], [role="textbox"], [disabled], [aria-disabled="true"]')) return null
  const button = target.closest('button, [role="button"]')
  if (!button) return null
  try {
    // Header buttons have no plugin anchor or view id. Reject duplicate names,
    // including collisions between a built-in view and an extension.
    if (button.matches('[data-conversation-tabs][role="tablist"] > button[role="tab"]')) {
      const label = tabLabel(button)
      return label ? pick(ctx, 'conversation.view', null, label) : null
    }

    // The sidebar shell owns the button. Its icon belongs to the actual entry.
    const icon = button.querySelector(panelIcon)
    if (icon) {
      const owner = icon.getAttribute('data-plugin')
      const label = clean(button.getAttribute('aria-label'))
      return owner && label ? pick(ctx, 'sidebar.panellist', owner, label) : null
    }

    const item = button.closest('[data-slot-item][data-plugin]')
    const slot = item?.parentElement?.getAttribute('data-slot')
    if (!actionSlots.has(slot)) return null
    const owner = item.getAttribute('data-plugin')
    const match = owner ? pick(ctx, slot, owner, undefined, item) : null
    // Action registrations often have only an internal id. Prefer the
    // button's accessible name, without reading arbitrary rendered content.
    if (match && match.label === match.id) {
      const caption = clean(button.getAttribute('aria-label')) || clean(button.getAttribute('title'))
      if (caption && caption.length <= 48) match.label = caption
    }
    return match
  } catch {
    // A disappearing registration or a throwing locale thunk must not consume
    // an unrelated native click during plugin reload.
    return null
  }
}
