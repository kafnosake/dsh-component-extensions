// Independent fixture for testing DSH-standard slots. No component-session API.
window.__ModuleLoader__.load({
  id: 'dsh-example-gallery',
  factory(require) {
    const h = require('react').createElement
    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.slots.inject('conversation.view', () => ctx.slots.register({
          name: 'conversation.view', id: 'gallery', order: 20, label: () => '画廊',
        }, () => h('h2', null, '示例画廊')))
        ctx.slots.inject('conversation.input.left', () => ctx.slots.register({
          name: 'conversation.input.left', id: 'studio', order: 12, label: '图像工作台',
        }, () => h('button', { type: 'button', onClick: e => { e.currentTarget.textContent = '已打开' } }, '图像工作台')))
      },
    }
  },
})
