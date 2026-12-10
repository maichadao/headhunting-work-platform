/** Three ranked sheets and a ruler: the same mark as the login screen, no illustration, no emoji. */
function Art() {
  return (
    <svg className="empty-art" viewBox="0 0 96 64" aria-hidden="true" focusable="false">
      <rect x="5" y="10" width="58" height="8" fill="none" stroke="currentColor" strokeWidth="1" opacity=".28" />
      <rect x="5" y="26" width="42" height="8" fill="none" stroke="currentColor" strokeWidth="1" opacity=".42" />
      <rect x="5" y="42" width="26" height="8" fill="none" stroke="currentColor" strokeWidth="1" opacity=".6" />
      <path d="M78 8v48" stroke="currentColor" strokeWidth="1" opacity=".35" />
      <path d="M74 8h8M74 56h8" stroke="currentColor" strokeWidth="1" opacity=".55" />
      <circle cx="78" cy="20" r="2.6" fill="currentColor" opacity=".8" />
    </svg>
  )
}

/** Used where a list would be: one line art, one title, one sentence about what to do next. */
export function Empty({ title, note }: { title: string; note: string }) {
  return (
    <div className="empty">
      <Art />
      <p className="empty-title">{title}</p>
      <p className="empty-note">{note}</p>
    </div>
  )
}
