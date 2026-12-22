import { Download, Lock, ZoomIn, ZoomOut } from 'lucide-react'
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'

import { EmptyState } from '@/components/EmptyState'
import { ErrorState } from '@/components/ErrorState'
import { Field } from '@/components/Field'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import type { PDFDocumentProxy } from '@/lib/reading/pdf'
import { cn, pluralize } from '@/lib/utils'
import { DOCX_MIME } from '@shared/file-type'

type PreviewProps = {
  file: Blob
  mime: string
  name: string
  /** Scrolls here whenever `jump` changes. */
  page?: number
  jump?: number
  onDownload?: () => void
}

const Loading = () => <p role="status" className="py-20 text-center text-sm text-muted-foreground">Opening the document…</p>

/** Shows a file inside the app. The file is drawn, never executed. */
export function Preview({ file, mime, name, page, jump, onDownload }: PreviewProps) {
  const fallback = (
    <ErrorState
      title="This file cannot be shown here" description="It may be damaged. You can still download it and try another app." className="border-0"
    >
      {onDownload ? <Button onClick={onDownload}><Download aria-hidden="true" />Download</Button> : null}
    </ErrorState>
  )
  if (mime === 'application/pdf') return <PdfPreview file={file} name={name} page={page} jump={jump} fallback={fallback} />
  if (mime.startsWith('image/')) return <ImagePreview file={file} name={name} fallback={fallback} />
  return <TextPreview file={file} mime={mime} fallback={fallback} />
}

function Toolbar({ children, zoom, setZoom }: { children?: ReactNode; zoom: number; setZoom: (zoom: number) => void }) {
  return (
    <div className="flex items-center gap-1 border-b border-border px-3 py-1.5 text-xs text-muted-foreground">
      <span className="flex-1 truncate">{children}</span>
      <Button variant="ghost" size="icon-sm" disabled={zoom <= 0.5} onClick={() => setZoom(zoom - 0.25)}><ZoomOut aria-hidden="true" /><span className="sr-only">Zoom out</span></Button>
      <span className="w-10 text-center tabular-nums">{Math.round(zoom * 100)}%</span>
      <Button variant="ghost" size="icon-sm" disabled={zoom >= 3} onClick={() => setZoom(zoom + 0.25)}><ZoomIn aria-hidden="true" /><span className="sr-only">Zoom in</span></Button>
    </div>
  )
}

function ImagePreview({ file, name, fallback }: { file: Blob; name: string; fallback: ReactNode }) {
  const [url, setUrl] = useState('')
  const [failed, setFailed] = useState(false)
  const [zoom, setZoom] = useState(1)
  useEffect(() => {
    const next = URL.createObjectURL(file)
    setUrl(next)
    setFailed(false)
    return () => URL.revokeObjectURL(next)
  }, [file])
  if (failed) return fallback
  return (
    <>
      <Toolbar zoom={zoom} setZoom={setZoom}>{name}</Toolbar>
      <div className="flex-1 overflow-auto p-4">
        {url ? <img src={url} alt={name} onError={() => setFailed(true)} className="mx-auto max-w-none rounded" style={{ width: zoom === 1 ? undefined : `${zoom * 100}%`, maxWidth: zoom === 1 ? '100%' : 'none' }} /> : null}
      </div>
    </>
  )
}

function TextPreview({ file, mime, fallback }: { file: Blob; mime: string; fallback: ReactNode }) {
  const [text, setText] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let stale = false
    void (async () => {
      const next = mime === DOCX_MIME
        ? (await import('@/lib/reading/docx')).docxText(new Uint8Array(await file.arrayBuffer()))
        : await file.text()
      if (!stale) setText(next)
    })().catch(() => !stale && setFailed(true))
    return () => {
      stale = true
    }
  }, [file, mime])
  if (failed) return fallback
  if (text === null) return <Loading />
  return (
    <div className="flex-1 overflow-auto p-5">
      {mime === DOCX_MIME ? <p className="mb-4 text-xs text-muted-foreground">Text only. Download the file to see its layout and pictures.</p> : null}
      {/* Rendered as plain text, so markup in the file stays harmless. */}
      <pre className={cn('break-words whitespace-pre-wrap', mime === 'text/csv' ? 'font-mono text-xs' : 'font-sans text-sm leading-relaxed')}>
        {text.length > 500_000 ? `${text.slice(0, 500_000)}\n…` : text || 'This file has no text.'}
      </pre>
    </div>
  )
}

function PdfPreview({ file, name, page, jump, fallback }: { file: Blob; name: string; page?: number; jump?: number; fallback: ReactNode }) {
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null)
  const [state, setState] = useState<'loading' | 'ready' | 'failed' | 'locked' | 'wrong'>('loading')
  const [password, setPassword] = useState('')
  const [attempt, setAttempt] = useState<string>()
  const [zoom, setZoom] = useState(1)
  const [current, setCurrent] = useState(1)
  const [ratio, setRatio] = useState(1.414)
  const scroller = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let stale = false
    let opened: PDFDocumentProxy | undefined
    setState('loading')
    void (async () => {
      const { openPdf, PasswordProtected } = await import('@/lib/reading/pdf')
      try {
        opened = await openPdf(file, attempt)
        const { width, height } = (await opened.getPage(1)).getViewport({ scale: 1 })
        if (stale) return void opened.loadingTask.destroy()
        setRatio(height / width)
        setPdf(opened)
        setState('ready')
      } catch (cause) {
        if (!stale) setState(cause instanceof PasswordProtected ? (attempt ? 'wrong' : 'locked') : 'failed')
      }
    })().catch(() => !stale && setState('failed'))
    return () => {
      stale = true
      setPdf(null)
      void opened?.loadingTask.destroy()
    }
  }, [file, attempt])

  useEffect(() => {
    if (state !== 'ready' || !page) return
    const target = scroller.current?.querySelector<HTMLElement>(`[data-page="${page}"]`)
    if (target && scroller.current) scroller.current.scrollTo({ top: target.offsetTop - 12 })
  }, [page, jump, state])

  const visible = useCallback((n: number) => setCurrent(n), [])

  if (state === 'failed') return fallback
  if (state === 'locked' || state === 'wrong') {
    return (
      <form
        className="mx-auto flex w-full max-w-xs flex-col py-10"
        onSubmit={(event: FormEvent) => {
          event.preventDefault()
          setAttempt(password)
        }}
      >
        <EmptyState icon={Lock} title="This PDF has a password" description="DocNest does not store it. Enter it to look inside." compact className="py-0 sm:py-0" />
        <Field label="Password" error={state === 'wrong' ? 'That password did not open the file.' : null} className="mt-5">
          {(control) => <Input {...control} type="password" autoComplete="off" value={password} onChange={(event) => setPassword(event.target.value)} />}
        </Field>
        <Button type="submit" variant="primary" className="mt-3" disabled={!password}>Open</Button>
      </form>
    )
  }
  if (!pdf || state === 'loading') return <Loading />
  return (
    <>
      <Toolbar zoom={zoom} setZoom={setZoom}>Page {current} of {pluralize(pdf.numPages, 'page')}</Toolbar>
      <div ref={scroller} tabIndex={0} role="region" aria-label={`${name}, ${pluralize(pdf.numPages, 'page')}`} className="relative flex-1 overflow-auto bg-surface-sunken p-3">
        {Array.from({ length: pdf.numPages }, (_, index) => <PdfPage key={index} pdf={pdf} number={index + 1} zoom={zoom} ratio={ratio} onVisible={visible} />)}
      </div>
    </>
  )
}

/** Draws itself only while near the screen, so long documents stay light. */
function PdfPage({ pdf, number, zoom, ratio, onVisible }: { pdf: PDFDocumentProxy; number: number; zoom: number; ratio: number; onVisible: (page: number) => void }) {
  const box = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const [near, setNear] = useState(false)
  const [shape, setShape] = useState(ratio)

  useEffect(() => {
    const node = box.current
    if (!node) return
    const root = node.parentElement
    const close = new IntersectionObserver(([entry]) => setNear(entry.isIntersecting), { root, rootMargin: '100% 0px' })
    const middle = new IntersectionObserver(([entry]) => entry.isIntersecting && onVisible(number), { root, rootMargin: '-50% 0px -50% 0px' })
    close.observe(node)
    middle.observe(node)
    return () => {
      close.disconnect()
      middle.disconnect()
    }
  }, [number, onVisible])

  useEffect(() => {
    const target = canvas.current
    const width = box.current?.clientWidth
    if (!near || !target || !width) return
    let stale = false
    void (async () => {
      const { renderPage } = await import('@/lib/reading/pdf')
      const page = await pdf.getPage(number)
      if (stale) return
      const base = page.getViewport({ scale: 1 })
      setShape(base.height / base.width)
      // Drawn aside first: two renders must never share one canvas.
      const buffer = document.createElement('canvas')
      await renderPage(page, buffer, (width / base.width) * Math.min(window.devicePixelRatio || 1, 2))
      if (stale) return
      target.width = buffer.width
      target.height = buffer.height
      target.getContext('2d')?.drawImage(buffer, 0, 0)
    })().catch(() => {})
    return () => {
      stale = true
      target.width = target.height = 0
    }
  }, [near, pdf, number, zoom])

  return (
    <div ref={box} data-page={number} className="mx-auto mb-3 overflow-hidden bg-white shadow-card" style={{ width: `${zoom * 100}%`, aspectRatio: `1 / ${shape}` }}>
      <canvas ref={canvas} role="img" aria-label={`Page ${number}`} className="block size-full" />
    </div>
  )
}
