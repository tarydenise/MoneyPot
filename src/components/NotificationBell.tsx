import { useMutation, useQuery } from 'convex/react'
import { useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { api } from '../../convex/_generated/api'
import { formatDateTime, formatMoney, formatPayoutTime } from '../lib/format'
import { BellIcon } from './Icons'
import Popover from './Popover'

// Amounts and times are saved as numbers, and shown in the user's language.
function textParams({ amountCents, dueAt, ...params }: Record<string, string | number>) {
  return {
    ...params,
    ...(typeof amountCents === 'number' && { amount: formatMoney(amountCents) }),
    ...(typeof dueAt === 'number' && { time: formatPayoutTime(dueAt) }),
  }
}

/** The bell, with its unread count. Closing the list marks everything read. */
export default function NotificationBell() {
  const { t } = useTranslation()
  const notifications = useQuery(api.notifications.list)
  const markAllRead = useMutation(api.notifications.markAllRead)
  const [open, setOpen] = useState(false)
  const unread = notifications?.unread ?? 0

  const onOpenChange = useCallback(
    (next: boolean) => {
      setOpen(next)
      if (!next && unread > 0) void markAllRead()
    },
    [unread, markAllRead],
  )

  return (
    <Popover
      open={open}
      onOpenChange={onOpenChange}
      label={t('notifications.bell', { unread })}
      buttonClassName="relative flex size-10 items-center justify-center rounded-full bg-white/15 hover:bg-white/25"
      button={
        <>
          <BellIcon className="size-5" />
          {unread > 0 && (
            <span className="absolute -top-1 -right-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-gold px-1 text-xs font-bold text-teal-dark">
              {unread}
            </span>
          )}
        </>
      }
    >
      <h2 className="text-lg font-bold">{t('notifications.title')}</h2>
      {notifications === undefined || notifications.items.length === 0 ? (
        <p className="mt-2">{t('notifications.empty')}</p>
      ) : (
        <ul className="mt-1 max-h-96 divide-y divide-aqua overflow-y-auto">
          {notifications.items.map((item) => (
            <li key={item.id} className="flex items-start gap-2 py-3">
              <span aria-hidden="true" className={`mt-2 size-2 shrink-0 rounded-full ${item.read ? '' : 'bg-gold'}`} />
              <div className="min-w-0">
                <p className={`break-words ${item.read ? '' : 'font-semibold'}`}>
                  {/* SR6: the room's Join button is on the group page. */}
                  {item.kind === 'roomOpened' ? (
                    <Link to={`/groups/${item.params.groupId}`} onClick={() => onOpenChange(false)} className="underline">
                      {t(`notifications.${item.kind}`, textParams(item.params))}
                    </Link>
                  ) : (
                    t(`notifications.${item.kind}`, textParams(item.params))
                  )}
                </p>
                <p className="text-sm text-muted">{formatDateTime(item.at)}</p>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Popover>
  )
}
