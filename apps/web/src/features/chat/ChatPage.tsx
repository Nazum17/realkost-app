import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, ApiError, type ChatMessage, type ChatSide, type Conversation } from '../../lib/api';
import { useAuth } from '../auth/auth';
import styles from './Chat.module.css';

const LIST_POLL = 15_000;
const THREAD_POLL = 5_000;

const time = (iso: string) => new Date(iso).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
const day = (iso: string) => new Date(iso).toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long' });
const shortWhen = (iso: string) => {
  const d = new Date(iso);
  const today = new Date();
  return d.toDateString() === today.toDateString() ? time(iso) : d.toLocaleDateString('id-ID', { day: 'numeric', month: 'short' });
};

/** Chat internal penyewa dan pemilik. Pesan diperbarui berkala (polling), tanpa layanan pihak ketiga. */
export function ChatPage() {
  const { account } = useAuth();
  const side: ChatSide = account?.type === 'owner' ? 'owner' : 'customer';
  const [params, setParams] = useSearchParams();
  const activeId = Number(params.get('c')) || null;

  const list = useQuery({
    queryKey: ['chat', side, 'list'],
    queryFn: () => api.chat.list(side),
    refetchInterval: LIST_POLL,
  });
  const conversations = list.data?.conversations ?? [];
  const active = conversations.find((c) => c.id === activeId) ?? null;

  return (
    <div className={styles.page}>
      <header className={styles.head}>
        <h1>Pesan</h1>
        <p>{side === 'customer' ? 'Tanya langsung ke pemilik kos tanpa perlu bertukar nomor.' : 'Pesan dari calon penyewa dan penghuni kos kamu.'}</p>
      </header>

      <div className={styles.shell} data-open={active ? 'thread' : 'list'}>
        <aside className={styles.list} aria-label="Daftar percakapan">
          {list.isPending && <p className={styles.empty}>Memuat percakapan…</p>}
          {list.isError && <p className={styles.empty}>Percakapan belum bisa dimuat. <button type="button" onClick={() => list.refetch()}>Coba lagi</button></p>}
          {list.isSuccess && conversations.length === 0 && (
            <div className={styles.empty}>
              <p><b>Belum ada percakapan.</b></p>
              {side === 'customer'
                ? <p>Buka halaman kos lalu tekan <b>Chat pemilik</b> untuk bertanya. <Link to="/cari">Cari kos</Link></p>
                : <p>Pesan dari calon penyewa akan muncul di sini.</p>}
            </div>
          )}
          <ul>
            {conversations.map((c) => (
              <li key={c.id}>
                <button type="button" className={styles.item} aria-current={c.id === activeId} onClick={() => setParams({ c: String(c.id) })}>
                  <span className={styles.avatar} aria-hidden="true">{(c.with.name ?? '?').charAt(0).toUpperCase()}</span>
                  <span className={styles.itemText}>
                    <span className={styles.itemTop}>
                      <b>{c.with.name ?? 'Pengguna'} <RelationTag side={side} relation={c.relation} /></b>
                      {c.lastMessage && <time dateTime={c.lastMessage.at}>{shortWhen(c.lastMessage.at)}</time>}
                    </span>
                    <span className={styles.itemKos}>{c.listing.name}</span>
                    <span className={styles.itemLast}>
                      {c.lastMessage ? `${c.lastMessage.mine ? 'Kamu: ' : ''}${c.lastMessage.body}` : 'Belum ada pesan'}
                    </span>
                  </span>
                  {c.unread > 0 && <span className={styles.badge} aria-label={`${c.unread} pesan belum dibaca`}>{c.unread}</span>}
                </button>
              </li>
            ))}
          </ul>
        </aside>

        <section className={styles.thread} aria-label="Isi percakapan">
          {active ? (
            <Thread key={active.id} side={side} conversation={active} onBack={() => setParams({})} />
          ) : (
            <div className={styles.placeholder}>
              <p>{conversations.length ? 'Pilih percakapan di sebelah kiri.' : 'Percakapan yang kamu buka akan tampil di sini.'}</p>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

function Thread({ side, conversation, onBack }: { side: ChatSide; conversation: Conversation; onBack: () => void }) {
  const qc = useQueryClient();
  const inputId = useId();
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const lastId = messages.length ? messages[messages.length - 1]!.id : 0;

  // Muat awal + ambil pesan baru berkala (hanya yang id-nya lebih besar).
  const poll = useQuery({
    queryKey: ['chat', side, 'messages', conversation.id, lastId],
    queryFn: () => api.chat.messages(side, conversation.id, lastId || undefined),
    refetchInterval: THREAD_POLL,
  });
  useEffect(() => {
    const fresh = poll.data?.messages;
    if (!fresh) return;
    setLoaded(true);
    if (!fresh.length) return;
    setMessages((prev) => {
      const seen = new Set(prev.map((m) => m.id));
      return [...prev, ...fresh.filter((m) => !seen.has(m.id))];
    });
  }, [poll.data]);

  // Tandai sudah dibaca saat ada pesan baru dari lawan bicara.
  const lastTheirs = useMemo(() => [...messages].reverse().find((m) => !m.mine)?.id ?? 0, [messages]);
  useEffect(() => {
    if (!loaded) return;
    api.chat.read(side, conversation.id)
      .then(() => qc.invalidateQueries({ queryKey: ['chat', side, 'list'] }))
      .catch(() => undefined);
  }, [side, conversation.id, lastTheirs, loaded, qc]);

  useEffect(() => {
    const el = scroller.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages.length]);

  const send = useMutation({
    mutationFn: (body: string) => api.chat.send(side, conversation.id, body),
    onSuccess: ({ message }) => {
      setMessages((prev) => (prev.some((m) => m.id === message.id) ? prev : [...prev, message]));
      setDraft('');
      setError(null);
      qc.invalidateQueries({ queryKey: ['chat', side, 'list'] });
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : 'Pesan gagal terkirim. Coba lagi.'),
  });

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const body = draft.trim();
    if (!body || send.isPending) return;
    send.mutate(body);
  }

  const groups = useMemo(() => {
    const out: { day: string; items: ChatMessage[] }[] = [];
    for (const m of messages) {
      const d = day(m.at);
      if (out.at(-1)?.day !== d) out.push({ day: d, items: [] });
      out.at(-1)!.items.push(m);
    }
    return out;
  }, [messages]);

  return (
    <>
      <header className={styles.threadHead}>
        <button type="button" className={styles.back} onClick={onBack} aria-label="Kembali ke daftar percakapan">‹</button>
        <div>
          <b>{conversation.with.name ?? 'Pengguna'} <RelationTag side={side} relation={conversation.relation} /></b>
          <Link to={`/kos/${conversation.listing.id}`}>{conversation.listing.name}{conversation.listing.city ? `, ${conversation.listing.city}` : ''}</Link>
        </div>
      </header>

      <div className={styles.messages} ref={scroller} aria-live="polite">
        {!loaded && <p className={styles.empty}>Memuat pesan…</p>}
        {loaded && messages.length === 0 && (
          <p className={styles.hello}>
            {side === 'customer'
              ? 'Mulai dengan menanyakan hal yang belum ada di halaman kos, misalnya jam malam, parkir, atau kapan kamar bisa dilihat.'
              : 'Belum ada pesan di percakapan ini.'}
          </p>
        )}
        {groups.map((g) => (
          <div key={g.day} className={styles.dayGroup}>
            <p className={styles.day}><span>{g.day}</span></p>
            {g.items.map((m) => (
              <div key={m.id} className={styles.bubble} data-mine={m.mine}>
                <p>{m.body}</p>
                <time dateTime={m.at}>{time(m.at)}</time>
              </div>
            ))}
          </div>
        ))}
      </div>

      <form className={styles.composer} onSubmit={submit}>
        <label htmlFor={inputId} className="visually-hidden">Tulis pesan</label>
        <textarea
          id={inputId}
          rows={1}
          maxLength={2000}
          value={draft}
          placeholder="Tulis pesan…"
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) submit(e);
          }}
        />
        <button type="submit" disabled={!draft.trim() || send.isPending}>{send.isPending ? 'Mengirim…' : 'Kirim'}</button>
        {error && <p className={styles.error} role="alert">{error}</p>}
      </form>
      <p className={styles.privacy}>Jangan kirim kata sandi, kode OTP, atau data kartu lewat chat.</p>
    </>
  );
}

/**
 * Label relasi dari database: pemilik melihat "Penghuni" hanya untuk penyewa yang sedang menghuni kosnya;
 * penyewa melihat "Pemilik kos" untuk pemilik kos yang sedang ia tempati.
 */
function RelationTag({ side, relation }: { side: ChatSide; relation?: 'resident' | 'prospect' }) {
  if (!relation) return null;
  const label = side === 'owner'
    ? (relation === 'resident' ? 'Penghuni' : 'Calon penyewa')
    : (relation === 'resident' ? 'Pemilik kos' : 'Pemilik');
  return <span className={styles.relation} data-relation={relation}>{label}</span>;
}
