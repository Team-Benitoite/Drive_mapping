import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from 'react';

export interface HumanVerificationProps {
  verified: boolean;
  onVerifiedChange: (verified: boolean) => void;
  resetKey?: number | string;
  compact?: boolean;
  label?: string;
}

interface MathChallenge {
  question: string;
  answer: number;
  choices: number[];
}

function createMathChallenge(): MathChallenge {
  const isAddition = Math.random() >= 0.4;
  let left = Math.floor(Math.random() * 9) + 2;
  let right = Math.floor(Math.random() * 9) + 1;
  if (!isAddition && left < right) {
    const swap = left;
    left = right;
    right = swap;
  }

  const answer = isAddition ? left + right : left - right;
  const question = isAddition ? `${left} ＋ ${right} ＝ ?` : `${left} － ${right} ＝ ?`;

  const optionSet = new Set<number>([answer]);
  while (optionSet.size < 4) {
    const offset = Math.floor(Math.random() * 7) - 3;
    const candidate = Math.max(0, answer + (offset === 0 ? 4 : offset));
    optionSet.add(candidate);
  }

  const choices = Array.from(optionSet).sort((a, b) => a - b);
  return { question, answer, choices };
}

const SLIDE_COMPLETE_THRESHOLD = 92;

export default function HumanVerification({
  verified,
  onVerifiedChange,
  resetKey,
  compact = false,
  label = '人間確認（スパム防止）',
}: HumanVerificationProps) {
  const [mode, setMode] = useState<'slider' | 'quiz'>('slider');
  const [progress, setProgress] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [challenge, setChallenge] = useState<MathChallenge>(() =>
    createMathChallenge(),
  );
  const [quizError, setQuizError] = useState('');
  const [honeypot, setHoneypot] = useState('');

  const trackRef = useRef<HTMLDivElement>(null);
  const dragActiveRef = useRef(false);

  const resetChallenge = useCallback(() => {
    setProgress(0);
    setDragging(false);
    setQuizError('');
    setChallenge(createMathChallenge());
    onVerifiedChange(false);
  }, [onVerifiedChange]);

  useEffect(() => {
    if (resetKey === undefined) return;
    setProgress(0);
    setDragging(false);
    setQuizError('');
    setHoneypot('');
    setChallenge(createMathChallenge());
  }, [resetKey]);

  const progressClamped = useMemo(
    () => (verified ? 100 : Math.min(Math.max(progress, 0), 100)),
    [progress, verified],
  );

  function computeProgressFromClientX(clientX: number): number {
    const track = trackRef.current;
    if (!track) return 0;
    const rect = track.getBoundingClientRect();
    const knobSize = compact ? 38 : 44;
    const usableWidth = Math.max(rect.width - knobSize - 8, 1);
    const rawOffset = clientX - rect.left - knobSize / 2 - 4;
    return Math.min(Math.max(Math.round((rawOffset / usableWidth) * 100), 0), 100);
  }

  function completeIfHuman() {
    if (honeypot.trim()) {
      setQuizError('送信を確認できませんでした。もう一度お試しください。');
      onVerifiedChange(false);
      setProgress(0);
      return;
    }
    setProgress(100);
    setQuizError('');
    onVerifiedChange(true);
  }

  function handlePointerDown(event: PointerEvent<HTMLDivElement>) {
    if (verified) return;
    if (event.button !== 0 && event.pointerType === 'mouse') return;
    event.preventDefault();
    event.stopPropagation();

    dragActiveRef.current = true;
    setDragging(true);
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // ignore if capture is unsupported
    }

    const next = computeProgressFromClientX(event.clientX);
    setProgress(next);
  }

  function handlePointerMove(event: PointerEvent<HTMLDivElement>) {
    if (!dragActiveRef.current || verified) return;
    const next = computeProgressFromClientX(event.clientX);
    setProgress(next);
    if (next >= SLIDE_COMPLETE_THRESHOLD) {
      dragActiveRef.current = false;
      setDragging(false);
      completeIfHuman();
    }
  }

  function handlePointerUp(event: PointerEvent<HTMLDivElement>) {
    if (!dragActiveRef.current) return;
    dragActiveRef.current = false;
    setDragging(false);
    try {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
    } catch {
      // ignore
    }

    const finalProgress = computeProgressFromClientX(event.clientX);
    if (finalProgress >= SLIDE_COMPLETE_THRESHOLD) {
      completeIfHuman();
    } else {
      setProgress(0);
    }
  }

  function handleSliderKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (verified) return;
    if (event.key === 'ArrowRight') {
      event.preventDefault();
      const next = Math.min(progress + 25, 100);
      if (next >= SLIDE_COMPLETE_THRESHOLD) {
        completeIfHuman();
      } else {
        setProgress(next);
      }
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault();
      setProgress((prev) => Math.max(prev - 25, 0));
    } else if (event.key === 'End' || event.key === 'Enter') {
      event.preventDefault();
      completeIfHuman();
    }
  }

  function handleQuizChoice(choice: number) {
    if (honeypot.trim()) {
      setQuizError('確認に失敗しました。');
      onVerifiedChange(false);
      return;
    }
    if (choice === challenge.answer) {
      setQuizError('');
      onVerifiedChange(true);
    } else {
      setQuizError('答えが違います。新しい問題でもう一度お試しください。');
      setChallenge(createMathChallenge());
      onVerifiedChange(false);
    }
  }

  return (
    <div
      className={`human-verify-box ${verified ? 'is-verified' : ''} ${
        compact ? 'is-compact' : ''
      }`}
    >
      <input
        type="text"
        name="website_url_check"
        value={honeypot}
        onChange={(event) => {
          setHoneypot(event.target.value);
          if (event.target.value.trim()) {
            onVerifiedChange(false);
          }
        }}
        className="human-honeypot"
        tabIndex={-1}
        aria-hidden="true"
        autoComplete="off"
      />

      <div className="human-verify-header">
        <div className="human-verify-title-wrap">
          <span className="human-verify-shield" aria-hidden="true">
            {verified ? '✓' : '🛡'}
          </span>
          <span className="human-verify-title">{label}</span>
        </div>

        {!verified ? (
          <button
            type="button"
            className="human-verify-mode-btn"
            onClick={() => {
              setQuizError('');
              setProgress(0);
              setMode((prev) => (prev === 'slider' ? 'quiz' : 'slider'));
            }}
          >
            {mode === 'slider' ? '計算問題に切替' : 'スライダーに戻す'}
          </button>
        ) : (
          <button
            type="button"
            className="human-verify-reset-btn"
            onClick={resetChallenge}
          >
            やり直す
          </button>
        )}
      </div>

      {verified ? (
        <div className="human-verify-done" role="status">
          <span className="human-verify-done-icon" aria-hidden="true">
            ✅
          </span>
          <span>人間確認が完了しました</span>
        </div>
      ) : mode === 'slider' ? (
        <div className="human-slider-area">
          <div
            ref={trackRef}
            className={`human-slider-track ${dragging ? 'is-dragging' : ''}`}
          >
            <div
              className="human-slider-fill"
              style={{ width: `${progressClamped}%` }}
              aria-hidden="true"
            />
            <span className="human-slider-hint" aria-hidden="true">
              車を右端のゴールまでスライド →
            </span>
            <span className="human-slider-goal" aria-hidden="true">
              🏁
            </span>
            <div
              role="slider"
              tabIndex={0}
              aria-label="人間確認スライダー（右端まで動かしてください）"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={progressClamped}
              className="human-slider-knob"
              style={{
                left: `calc(${progressClamped}% - ${(progressClamped / 100) * (compact ? 46 : 52)}px + 4px)`,
              }}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
              onKeyDown={handleSliderKeyDown}
            >
              🚗
            </div>
          </div>
        </div>
      ) : (
        <div className="human-quiz-area">
          <div className="human-quiz-prompt-row">
            <span className="human-quiz-question">{challenge.question}</span>
            <button
              type="button"
              className="human-quiz-refresh-btn"
              onClick={() => {
                setQuizError('');
                setChallenge(createMathChallenge());
              }}
            >
              別の問題
            </button>
          </div>
          <div className="human-quiz-choices">
            {challenge.choices.map((choice) => (
              <button
                key={choice}
                type="button"
                className="human-quiz-choice-btn"
                onClick={() => handleQuizChoice(choice)}
              >
                {choice}
              </button>
            ))}
          </div>
          {quizError && (
            <p className="human-quiz-error" role="alert">
              {quizError}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
