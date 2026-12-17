import { describe, expect, it } from 'vitest'
import { createUser, prisma, registerAdmin, useServer } from './helpers.js'

const srv = useServer()

describe('notifications', () => {
  it('are private to their owner and track read state', async () => {
    const s = srv.current()
    const admin = await registerAdmin(s)
    const viewer = await createUser(s, admin, 'viewer')

    await prisma.notification.createMany({
      data: [
        { userId: viewer.id, type: 'info', title: 'One', message: 'first' },
        { userId: viewer.id, type: 'info', title: 'Two', message: 'second' },
        { userId: admin.id, type: 'info', title: 'Admin only', message: 'private' },
      ],
    })

    const mine = await s.get('/notifications', viewer.token)
    expect(mine.data).toHaveLength(2)
    expect((await s.get('/notifications/unread-count', viewer.token)).data.count).toBe(2)

    const adminItem = (await s.get('/notifications', admin.token)).data.find((n: any) => n.title === 'Admin only')
    expect((await s.patch(`/notifications/${adminItem.id}/read`, {}, viewer.token)).status).toBe(403)
    expect((await s.delete(`/notifications/${adminItem.id}`, viewer.token)).status).toBe(403)

    const first = mine.data[0]
    expect((await s.patch(`/notifications/${first.id}/read`, {}, viewer.token)).data.read).toBe(true)
    expect((await s.get('/notifications/unread-count', viewer.token)).data.count).toBe(1)
    expect((await s.get('/notifications?unread=true', viewer.token)).data).toHaveLength(1)

    expect((await s.patch('/notifications/mark-all-read', {}, viewer.token)).status).toBe(200)
    expect((await s.get('/notifications/unread-count', viewer.token)).data.count).toBe(0)

    expect((await s.delete(`/notifications/${first.id}`, viewer.token)).status).toBe(200)
    expect((await s.get('/notifications', viewer.token)).data).toHaveLength(1)
  })
})
