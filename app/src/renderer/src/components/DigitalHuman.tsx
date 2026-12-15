import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ImagePlus, RotateCcw, Square, Volume2, VolumeX } from 'lucide-react'
import type { AppMessage } from '../../../shared/types'
import type { LiveMessage } from '../types'

export interface AmbientNotice {
  id: string
  title: string
  message: string
  tone: 'danger' | 'warn' | 'info'
}

interface DigitalHumanProps {
  messages: AppMessage[]
  live: LiveMessage | null
  running: boolean
  displayName: string
  ambient?: AmbientNotice | null
}

const TTS_KEY = 'hq.avatar.tts'
const VOICE_KEY = 'hq.avatar.voice'
const RATE_KEY = 'hq.avatar.rate'
const IMAGE_KEY = 'hq.avatar.image'
const MAX_IMAGE_BYTES = 3 * 1024 * 1024

function readStored(key: string, fallback: string): string {
  try {
    return localStorage.getItem(key) ?? fallback
  } catch {
    return fallback
  }
}

function writeStored(key: string, value: string): void {
  try {
    if (value) localStorage.setItem(key, value)
    else localStorage.removeItem(key)
  } catch {
    // ignore quota errors
  }
}

/** Downscale photos to keep localStorage small; GIFs are kept intact so they animate. */
function readImageFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(new Error('读取图片失败'))
    reader.onload = () => {
      const dataUrl = String(reader.result || '')
      if (file.type === 'image/gif') {
        resolve(dataUrl)
        return
      }
      const image = new Image()
      image.onload = () => {
        const max = 768
        const scale = Math.min(1, max / Math.max(image.width, image.height))
        const canvas = document.createElement('canvas')
        canvas.width = Math.round(image.width * scale)
        canvas.height = Math.round(image.height * scale)
        const context = canvas.getContext('2d')
        if (!context) {
          resolve(dataUrl)
          return
        }
        context.drawImage(image, 0, 0, canvas.width, canvas.height)
        resolve(canvas.toDataURL('image/png'))
      }
      image.onerror = () => resolve(dataUrl)
      image.src = dataUrl
    }
    reader.readAsDataURL(file)
  })
}

/** Strip markdown/code so TTS reads natural text instead of symbols. */
function toSpeech(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, '（代码块）')
    .replace(/`[^`]*`/g, '')
    // Drop emoji / pictographs so TTS never reads "grinning face" aloud.
    .replace(/[\p{Extended_Pictographic}\u{1F3FB}-\u{1F3FF}\uFE0F\u200D]/gu, ' ')
    // Full-width kaomoji such as (＾▽＾); keep brackets that contain real text.
    .replace(/[（(][^（()）\n]{0,8}[）)]/g, (match) =>
      /[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7afA-Za-z0-9]/.test(match.slice(1, -1)) ? match : ' '
    )
    // Common ASCII emoticons like :) :D ^_^ T_T Orz.
    .replace(/[:;=8xX][-^']?[)(DPpOo3|\\/]+/g, ' ')
    .replace(/[\^＾][_^\-oO▽ω∀‿◕ᴗ]{1,3}[\^＾]|T_T|ToT|Orz/gi, ' ')
    .replace(/[*_#>]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 2000)
}

type Viseme = 'closed' | 'A' | 'E' | 'I' | 'O' | 'U'

const VISEME_CYCLE: Viseme[] = ['A', 'E', 'I', 'O', 'U']

/** Rough per-character mouth shape: explicit for latin vowels, cycling for CJK. */
function visemeForChar(ch: string, index: number): Viseme {
  const lower = ch.toLowerCase()
  if (lower === 'a') return 'A'
  if (lower === 'e') return 'E'
  if (lower === 'i') return 'I'
  if (lower === 'o') return 'O'
  if (lower === 'u') return 'U'
  if (/[a-z]/.test(lower)) return 'E'
  const code = ch.codePointAt(0) ?? index
  return VISEME_CYCLE[code % VISEME_CYCLE.length]
}

export default function DigitalHuman({
  messages,
  live,
  running,
  displayName,
  ambient
}: DigitalHumanProps): React.JSX.Element {
  const [ttsEnabled, setTtsEnabled] = useState<boolean>(() => readStored(TTS_KEY, '0') === '1')
  const [voiceName, setVoiceName] = useState<string>(() => readStored(VOICE_KEY, ''))
  const [rate, setRate] = useState<number>(() => {
    const stored = Number(readStored(RATE_KEY, '1'))
    return Number.isFinite(stored) ? Math.min(1.5, Math.max(0.6, stored)) : 1
  })
  const [avatarSrc, setAvatarSrc] = useState<string>(() => readStored(IMAGE_KEY, ''))
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([])
  const [speaking, setSpeaking] = useState(false)
  const [viseme, setViseme] = useState<Viseme>('closed')
  const [hint, setHint] = useState('')
  const spokenRef = useRef<string>('')
  const spokenNoticeRef = useRef<string>('')
  const voicesRef = useRef<SpeechSynthesisVoice[]>([])
  const rateRef = useRef(rate)
  const voiceNameRef = useRef(voiceName)
  const visemeTimerRef = useRef<number | null>(null)
  rateRef.current = rate
  voiceNameRef.current = voiceName

  const lastAssistant = useMemo(() => {
    for (let index = messages.length - 1; index >= 0; index -= 1) {
      if (messages[index].role === 'assistant') return messages[index]
    }
    return null
  }, [messages])

  const liveText = live?.content?.trim() ?? ''
  const ambientText = ambient?.message.trim() ?? ''
  const bubble = liveText || ambientText || lastAssistant?.content?.trim() || ''
  const thinking = running && !liveText
  const state = speaking ? 'speaking' : thinking ? 'thinking' : 'idle'

  useEffect(() => {
    const load = (): void => {
      const list = window.speechSynthesis
        .getVoices()
        .filter((v) => v.lang.toLowerCase().startsWith('zh'))
      voicesRef.current = list
      setVoices(list)
    }
    load()
    window.speechSynthesis.addEventListener('voiceschanged', load)
    return () => window.speechSynthesis.removeEventListener('voiceschanged', load)
  }, [])

  const speak = useCallback((text: string): void => {
    if (!text) return
    const clearViseme = (): void => {
      if (visemeTimerRef.current !== null) {
        window.clearTimeout(visemeTimerRef.current)
        visemeTimerRef.current = null
      }
    }
    const chars = text.split('')
    let cursor = 0
    const stepViseme = (): void => {
      if (cursor >= chars.length) {
        setViseme('closed')
        return
      }
      const ch = chars[cursor]
      cursor += 1
      const isPause = /[\s，。！？、,.!?;:；：（）()【】]/.test(ch)
      setViseme(isPause ? 'closed' : visemeForChar(ch, cursor))
      const step = Math.max(70, Math.round(150 / rateRef.current))
      visemeTimerRef.current = window.setTimeout(stepViseme, step)
    }
    try {
      const utterance = new SpeechSynthesisUtterance(text)
      utterance.lang = 'zh-CN'
      utterance.rate = rateRef.current
      const voice = voicesRef.current.find((item) => item.name === voiceNameRef.current)
      if (voice) utterance.voice = voice
      utterance.onstart = () => {
        setSpeaking(true)
        stepViseme()
      }
      utterance.onend = () => {
        setSpeaking(false)
        clearViseme()
        setViseme('closed')
      }
      utterance.onerror = () => {
        setSpeaking(false)
        clearViseme()
        setViseme('closed')
      }
      window.speechSynthesis.cancel()
      window.speechSynthesis.speak(utterance)
    } catch {
      setSpeaking(false)
      clearViseme()
    }
  }, [])

  // Speak each completed assistant reply once. Depend only on the reply and the
  // toggle so async voice loading or rate changes do not interrupt the mouth
  // animation; voice is read at start, rate is read on every viseme step.
  useEffect(() => {
    if (!ttsEnabled || !lastAssistant) return
    const text = toSpeech(lastAssistant.content)
    if (!text || spokenRef.current === lastAssistant.id) return
    spokenRef.current = lastAssistant.id
    speak(text)
  }, [ttsEnabled, lastAssistant, speak])

  // 守护智能体的主动播报：只有通知变化时才读一次，切回本视图可补播。
  useEffect(() => {
    if (!ttsEnabled || !ambient) return
    const text = toSpeech(`${ambient.title}。${ambient.message}`)
    if (!text || spokenNoticeRef.current === ambient.id) return
    spokenNoticeRef.current = ambient.id
    speak(text)
  }, [ttsEnabled, ambient, speak])

  useEffect(() => {
    return () => {
      if (visemeTimerRef.current !== null) {
        window.clearTimeout(visemeTimerRef.current)
        visemeTimerRef.current = null
      }
      try {
        window.speechSynthesis.cancel()
      } catch {
        // ignore
      }
    }
  }, [])

  // 用户一旦点击或输入就打断播报，主动推送不能压过人的操作。
  useEffect(() => {
    if (!speaking) return
    const interrupt = (): void => {
      try {
        window.speechSynthesis.cancel()
      } catch {
        // ignore
      }
      if (visemeTimerRef.current !== null) {
        window.clearTimeout(visemeTimerRef.current)
        visemeTimerRef.current = null
      }
      setSpeaking(false)
      setViseme('closed')
    }
    window.addEventListener('pointerdown', interrupt, true)
    window.addEventListener('keydown', interrupt, true)
    return () => {
      window.removeEventListener('pointerdown', interrupt, true)
      window.removeEventListener('keydown', interrupt, true)
    }
  }, [speaking])

  const toggleTts = (): void => {
    setTtsEnabled((value) => {
      const next = !value
      writeStored(TTS_KEY, next ? '1' : '0')
      if (next) {
        // Turning it on should read the latest reply immediately, even if it was
        // already spoken in a previous session of the view.
        spokenRef.current = ''
      } else {
        try {
          window.speechSynthesis.cancel()
        } catch {
          // ignore
        }
        if (visemeTimerRef.current !== null) {
          window.clearTimeout(visemeTimerRef.current)
          visemeTimerRef.current = null
        }
        setSpeaking(false)
        setViseme('closed')
      }
      return next
    })
  }

  const stopSpeaking = (): void => {
    try {
      window.speechSynthesis.cancel()
    } catch {
      // ignore
    }
    if (visemeTimerRef.current !== null) {
      window.clearTimeout(visemeTimerRef.current)
      visemeTimerRef.current = null
    }
    setSpeaking(false)
    setViseme('closed')
  }

  const onPickImage = async (event: React.ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    if (!/^image\//.test(file.type)) {
      setHint('请选择图片文件')
      return
    }
    if (file.size > MAX_IMAGE_BYTES) {
      setHint('图片不要超过 3MB')
      return
    }
    try {
      const dataUrl = await readImageFile(file)
      setAvatarSrc(dataUrl)
      writeStored(IMAGE_KEY, dataUrl)
      setHint('')
    } catch {
      setHint('读取图片失败，请换一张')
    }
  }

  const clearAvatar = (): void => {
    setAvatarSrc('')
    writeStored(IMAGE_KEY, '')
    setHint('')
  }

  return (
    <div className={`digital-human dh-${state}`}>
      <div className="dh-stage">
        <div className="dh-aura" aria-hidden="true" />
        {avatarSrc ? (
          <img className="dh-custom-avatar" src={avatarSrc} alt="自定义数字人形象" />
        ) : (
          <svg className="dh-avatar" viewBox="0 20 240 185" role="img" aria-label="数字人助手形象">
            <g className="dh-head">
              <circle className="dh-ear" cx="54" cy="118" r="12" />
              <circle className="dh-ear" cx="186" cy="118" r="12" />
              <circle className="dh-face" cx="120" cy="112" r="70" />
              <path
                className="dh-hair"
                d="M50 108 Q54 32 120 32 Q186 32 190 108 Q178 74 146 64 Q120 92 94 64 Q62 74 50 108 Z"
              />
              <g className="dh-eyes">
                <ellipse className="dh-eye" cx="97" cy="114" rx="9" ry="12" />
                <ellipse className="dh-eye" cx="143" cy="114" rx="9" ry="12" />
                <circle className="dh-eye-glint" cx="100" cy="110" r="2.6" />
                <circle className="dh-eye-glint" cx="146" cy="110" r="2.6" />
              </g>
              <path className="dh-brow" d="M85 96 Q97 90 110 95" />
              <path className="dh-brow" d="M130 95 Q143 90 155 96" />
              <circle className="dh-blush" cx="80" cy="136" r="9" />
              <circle className="dh-blush" cx="160" cy="136" r="9" />
              <ellipse className={`dh-mouth v-${viseme.toLowerCase()}`} cx="120" cy="146" rx="13" ry="5" />
            </g>
          </svg>
        )}

        <div className="dh-bubble">
          {thinking
            ? '我正在思考…'
            : bubble
              ? bubble.slice(0, 220) + (bubble.length > 220 ? '…' : '')
              : '你好，我是华强以太的数字人助手，随时可以开始。'}
        </div>

        <div className="dh-thinking-dots" aria-hidden="true">
          <i />
          <i />
          <i />
        </div>
      </div>

      <div className="dh-controls">
        <span className="dh-name">{displayName}</span>
        <label className="dh-btn dh-upload" title="上传 PNG / JPG / GIF 立绘">
          <ImagePlus size={15} /> 上传立绘
          <input
            type="file"
            accept="image/png,image/jpeg,image/gif"
            hidden
            onChange={(event) => void onPickImage(event)}
          />
        </label>
        {avatarSrc && (
          <button type="button" className="dh-btn" onClick={clearAvatar}>
            <RotateCcw size={14} /> 恢复默认
          </button>
        )}
        <button
          type="button"
          className="dh-btn"
          onClick={toggleTts}
          title={ttsEnabled ? '关闭语音播报' : '开启语音播报'}
        >
          {ttsEnabled ? <Volume2 size={15} /> : <VolumeX size={15} />}
          {ttsEnabled ? '语音播报：开' : '语音播报：关'}
        </button>
        {ttsEnabled && (
          <select
            className="dh-select"
            value={voiceName}
            onChange={(event) => {
              setVoiceName(event.target.value)
              writeStored(VOICE_KEY, event.target.value)
            }}
            title="选择音色"
          >
            <option value="">默认音色</option>
            {voices.map((voice) => (
              <option key={voice.name} value={voice.name}>
                {voice.name}
              </option>
            ))}
          </select>
        )}
        {ttsEnabled && (
          <label className="dh-rate">
            语速
            <input
              type="range"
              min={0.6}
              max={1.5}
              step={0.1}
              value={rate}
              onChange={(event) => {
                const next = Number(event.target.value)
                setRate(next)
                writeStored(RATE_KEY, String(next))
              }}
            />
            <span>{rate.toFixed(1)}x</span>
          </label>
        )}
        {speaking && (
          <button type="button" className="dh-btn" onClick={stopSpeaking}>
            <Square size={14} /> 停止朗读
          </button>
        )}
      </div>
      {hint && <div className="dh-hint">{hint}</div>}
    </div>
  )
}