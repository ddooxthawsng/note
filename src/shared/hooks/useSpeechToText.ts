import { useEffect, useRef, useState } from 'react'

export function useSpeechToText(onTranscript: (text: string) => void, lang = 'vi-VN') {
  const [isListening, setIsListening] = useState(false)
  const recognitionRef = useRef<any>(null)
  const transcriptCallback = useRef(onTranscript)
  transcriptCallback.current = onTranscript

  const BrowserSpeechRecognition =
    typeof window !== 'undefined'
      ? (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition
      : null

  useEffect(() => {
    if (!BrowserSpeechRecognition) return

    const recognition = new BrowserSpeechRecognition()
    recognition.continuous = false
    recognition.interimResults = false
    recognition.lang = lang
    recognition.onstart = () => setIsListening(true)
    recognition.onend = () => setIsListening(false)
    recognition.onresult = (event: any) => {
      const text = event.results?.[0]?.[0]?.transcript
      if (text) transcriptCallback.current(text)
    }
    recognition.onerror = (event: any) => {
      console.error('Speech recognition error', event)
      setIsListening(false)
    }
    recognitionRef.current = recognition

    return () => {
      recognition.abort?.()
      recognitionRef.current = null
    }
  }, [BrowserSpeechRecognition, lang])

  function startListening() {
    if (!recognitionRef.current) {
      alert('Trình duyệt / WebView hiện tại chưa hỗ trợ Speech Recognition.')
      return
    }
    try {
      recognitionRef.current.start()
    } catch (error) {
      console.error(error)
    }
  }

  function stopListening() {
    recognitionRef.current?.stop()
  }

  function toggleListening() {
    if (isListening) {
      stopListening()
    } else {
      startListening()
    }
  }

  return {
    isListening,
    toggleListening,
    isSupported: Boolean(BrowserSpeechRecognition),
    engine: 'browser' as const,
  }
}
