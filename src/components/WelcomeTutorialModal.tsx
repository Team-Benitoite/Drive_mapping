import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

export const WELCOME_TUTORIAL_STORAGE_KEY = 'dm_welcome_tutorial_seen_v1';

export interface WelcomeTutorialModalProps {
  open: boolean;
  onClose: (dontShowAgain: boolean) => void;
}

interface TutorialPointItem {
  keyword: string;
  detail: string;
}

interface TutorialStepItem {
  id: string;
  badge: string;
  accentClass: string;
  title: string;
  body: string;
  points: TutorialPointItem[];
  hint: string;
  illustration: ReactNode;
}

const TUTORIAL_STEPS: TutorialStepItem[] = [
  {
    id: 'welcome',
    badge: 'WELCOME',
    accentClass: 'is-welcome',
    title: 'Drive mappingへようこそ！',
    body: '日本全国のドライブコースやおすすめスポットを、ボードゲームのような日本地図から楽しく探して記録できるマップアプリです。',
    points: [
      {
        keyword: '地図から直感的に探せる',
        detail: '都道府県マスを選んで、地域の人気ルートをチェックできます。',
      },
      {
        keyword: 'お気に入りを共有・保存',
        detail: '見つけたコースの保存や、あなたの走ったルートの投稿もできます。',
      },
    ],
    hint: '4つのポイントで基本の使い方をご案内します（約30秒）',
    illustration: (
      <svg
        viewBox="0 0 220 120"
        className="tutorial-svg"
        aria-hidden="true"
      >
        <rect x="8" y="8" width="204" height="104" rx="16" fill="#E0F2FE" stroke="#0F172A" strokeWidth="3.5" />
        <circle cx="174" cy="34" r="14" fill="#FACC15" stroke="#0F172A" strokeWidth="3" />
        <path d="M58 84 L96 34 L134 84 Z" fill="#FFFFFF" stroke="#0F172A" strokeWidth="3" strokeLinejoin="round" />
        <path d="M84 50 L96 34 L108 50 L101 47 L96 52 L91 47 Z" fill="#38BDF8" stroke="#0F172A" strokeWidth="2.5" strokeLinejoin="round" />
        <path d="M12 96 Q70 72 120 88 T208 80 L208 106 Q208 112 202 112 L14 112 Q8 112 8 106 Z" fill="#4ADE80" stroke="#0F172A" strokeWidth="3" />
        <path d="M24 110 C56 90 100 84 166 96" fill="none" stroke="#334155" strokeWidth="14" strokeLinecap="round" />
        <path d="M24 110 C56 90 100 84 166 96" fill="none" stroke="#FACC15" strokeWidth="2.5" strokeDasharray="7 6" strokeLinecap="round" />
        <rect x="44" y="64" width="46" height="20" rx="8" fill="#EF4444" stroke="#0F172A" strokeWidth="3" />
        <path d="M54 64 L61 52 L79 52 L85 64 Z" fill="#FEF08A" stroke="#0F172A" strokeWidth="3" strokeLinejoin="round" />
        <circle cx="55" cy="84" r="6.5" fill="#0F172A" />
        <circle cx="55" cy="84" r="2.5" fill="#FFFFFF" />
        <circle cx="79" cy="84" r="6.5" fill="#0F172A" />
        <circle cx="79" cy="84" r="2.5" fill="#FFFFFF" />
        <line x1="158" y1="42" x2="158" y2="86" stroke="#0F172A" strokeWidth="3" strokeLinecap="round" />
        <path d="M158 42 L188 49 L158 58 Z" fill="#FB923C" stroke="#0F172A" strokeWidth="2.5" strokeLinejoin="round" />
      </svg>
    ),
  },
  {
    id: 'explore',
    badge: 'STEP 01',
    accentClass: 'is-map',
    title: '1. 地図を動かしてルートを探そう',
    body: 'TOP画面の日本地図は、ドラッグで自由に動かしたり拡大・縮小したりしながら都道府県ごとのコースを探せます。',
    points: [
      {
        keyword: '都道府県マスをタップ',
        detail: '気になる地域をクリックすると、その都道府県の投稿一覧へ移動します。',
      },
      {
        keyword: '上部の「投稿一覧」から検索',
        detail: 'エリアやキーワードで条件を絞ってルートを探すこともできます。',
      },
    ],
    hint: '右上の「投稿件数」ボタンをONにすると、投稿が多い県がひと目でわかります',
    illustration: (
      <svg
        viewBox="0 0 220 120"
        className="tutorial-svg"
        aria-hidden="true"
      >
        <rect x="8" y="8" width="204" height="104" rx="16" fill="#EFF6FF" stroke="#0F172A" strokeWidth="3.5" />
        <rect x="26" y="24" width="38" height="28" rx="6" fill="#38BDF8" stroke="#0F172A" strokeWidth="2.8" />
        <rect x="68" y="24" width="38" height="28" rx="6" fill="#4ADE80" stroke="#0F172A" strokeWidth="2.8" />
        <rect x="110" y="24" width="38" height="28" rx="6" fill="#C084FC" stroke="#0F172A" strokeWidth="2.8" />
        <rect x="46" y="56" width="42" height="30" rx="6" fill="#FACC15" stroke="#0F172A" strokeWidth="2.8" />
        <rect x="92" y="56" width="42" height="30" rx="6" fill="#FB923C" stroke="#0F172A" strokeWidth="2.8" />
        <rect x="138" y="56" width="36" height="30" rx="6" fill="#FB7185" stroke="#0F172A" strokeWidth="2.8" />
        <circle cx="164" cy="44" r="18" fill="#FFFFFF" stroke="#0F172A" strokeWidth="3.5" />
        <circle cx="164" cy="44" r="10" fill="#BAE6FD" stroke="#0F172A" strokeWidth="2.5" />
        <line x1="177" y1="57" x2="194" y2="74" stroke="#0F172A" strokeWidth="5.5" strokeLinecap="round" />
        <path d="M98 70 L108 80 M98 80 L108 70" stroke="#0F172A" strokeWidth="2.5" strokeLinecap="round" opacity="0.25" />
      </svg>
    ),
  },
  {
    id: 'discover',
    badge: 'STEP 02',
    accentClass: 'is-discover',
    title: '2. 詳細・経由地・経路案内をチェック',
    body: '気になるルートや「おすすめイベント」カードを開くと、写真や経由スポットなどの詳細情報をまとめて確認できます。',
    points: [
      {
        keyword: 'Googleマップですぐ案内',
        detail: 'スタートからゴール・経由地を含むルート案内をワンタップで開けます。',
      },
      {
        keyword: 'いいね・お気に入り保存',
        detail: '走ってみたいコースを保存して、あとから見返すことができます。',
      },
    ],
    hint: '地図上で都道府県にカーソルを合わせると、地域のNo.1人気ルートが表示されます',
    illustration: (
      <svg
        viewBox="0 0 220 120"
        className="tutorial-svg"
        aria-hidden="true"
      >
        <rect x="8" y="8" width="204" height="104" rx="16" fill="#ECFDF5" stroke="#0F172A" strokeWidth="3.5" />
        <rect x="24" y="20" width="112" height="80" rx="12" fill="#FFFFFF" stroke="#0F172A" strokeWidth="3" />
        <rect x="33" y="29" width="94" height="34" rx="8" fill="#BAE6FD" stroke="#0F172A" strokeWidth="2.5" />
        <path d="M44 54 C62 36 88 54 114 38" fill="none" stroke="#EF4444" strokeWidth="4" strokeLinecap="round" />
        <circle cx="44" cy="54" r="4.5" fill="#FACC15" stroke="#0F172A" strokeWidth="2" />
        <circle cx="114" cy="38" r="4.5" fill="#4ADE80" stroke="#0F172A" strokeWidth="2" />
        <rect x="33" y="72" width="58" height="7" rx="3.5" fill="#0F172A" />
        <rect x="33" y="84" width="84" height="6" rx="3" fill="#94A3B8" />
        <rect x="148" y="26" width="48" height="68" rx="12" fill="#FEF08A" stroke="#0F172A" strokeWidth="3" />
        <path d="M172 38 C163 38 157 45 157 53 C157 65 172 78 172 78 C172 78 187 65 187 53 C187 45 181 38 172 38 Z" fill="#EF4444" stroke="#0F172A" strokeWidth="2.8" />
        <circle cx="172" cy="53" r="5" fill="#FFFFFF" stroke="#0F172A" strokeWidth="2.5" />
      </svg>
    ),
  },
  {
    id: 'create',
    badge: 'STEP 03',
    accentClass: 'is-create',
    title: '3. ドライブを投稿・記録しよう',
    body: 'アカウント登録してログインすると、走ったお気に入りコースを写真や地図付きでみんなにシェアできます。',
    points: [
      {
        keyword: 'メニューの「投稿する」から登録',
        detail: 'スタート・経由地・ゴールやGoogleマップURL、写真もかんたんに登録できます。',
      },
      {
        keyword: 'マイページでまとめて管理',
        detail: '自分の投稿の編集や、お気に入り・フォロー中ユーザーの確認ができます。',
      },
    ],
    hint: '1枚目に選んだ写真が一覧・おすすめカードのサムネイルになります',
    illustration: (
      <svg
        viewBox="0 0 220 120"
        className="tutorial-svg"
        aria-hidden="true"
      >
        <rect x="8" y="8" width="204" height="104" rx="16" fill="#FFF7ED" stroke="#0F172A" strokeWidth="3.5" />
        <rect x="26" y="24" width="96" height="72" rx="12" fill="#FFFFFF" stroke="#0F172A" strokeWidth="3" />
        <circle cx="74" cy="60" r="16" fill="#38BDF8" stroke="#0F172A" strokeWidth="3" />
        <circle cx="74" cy="60" r="7" fill="#FFFFFF" stroke="#0F172A" strokeWidth="2.5" />
        <rect x="61" y="18" width="26" height="10" rx="4" fill="#FACC15" stroke="#0F172A" strokeWidth="2.5" />
        <rect x="136" y="24" width="58" height="72" rx="12" fill="#FFFFFF" stroke="#0F172A" strokeWidth="3" />
        <circle cx="165" cy="48" r="12" fill="#FB923C" stroke="#0F172A" strokeWidth="2.8" />
        <path d="M148 80 C150 68 180 68 182 80" fill="#A855F7" stroke="#0F172A" strokeWidth="2.8" strokeLinecap="round" />
        <circle cx="122" cy="30" r="12" fill="#4ADE80" stroke="#0F172A" strokeWidth="2.8" />
        <path d="M116 30 L128 30 M122 24 L122 36" stroke="#0F172A" strokeWidth="3" strokeLinecap="round" />
      </svg>
    ),
  },
  {
    id: 'ready',
    badge: 'READY!',
    accentClass: 'is-ready',
    title: '準備バッチリ！さあ出発しよう',
    body: '説明は以上です！ルート検索や登録を楽しみましょう！',
    points: [
      {
        keyword: 'まずは日本地図をクリック',
        detail: '気になる都道府県や左側の「おすすめイベント」から覗いてみましょう。',
      },
      {
        keyword: '困ったときはメニューの「よくある質問」へ',
        detail: '右上三本バーのメニューから、ログインや投稿の詳しいQ&Aを確認できます。',
      },
    ],
    hint: '下の「さっそく始める！」を押すと日本地図画面へ進みます',
    illustration: (
      <svg
        viewBox="0 0 220 120"
        className="tutorial-svg"
        aria-hidden="true"
      >
        <rect x="8" y="8" width="204" height="104" rx="16" fill="#FEFCE8" stroke="#0F172A" strokeWidth="3.5" />
        <path d="M56 26 L61 36 L72 37 L64 45 L66 56 L56 51 L46 56 L48 45 L40 37 L51 36 Z" fill="#FACC15" stroke="#0F172A" strokeWidth="2.5" strokeLinejoin="round" />
        <path d="M166 24 L170 32 L179 33 L172 39 L174 48 L166 44 L158 48 L160 39 L153 33 L162 32 Z" fill="#38BDF8" stroke="#0F172A" strokeWidth="2.5" strokeLinejoin="round" />
        <line x1="88" y1="30" x2="78" y2="82" stroke="#0F172A" strokeWidth="3.2" strokeLinecap="round" />
        <path d="M88 30 L118 35 L112 53 L84 48 Z" fill="#EF4444" stroke="#0F172A" strokeWidth="2.8" strokeLinejoin="round" />
        <line x1="132" y1="30" x2="142" y2="82" stroke="#0F172A" strokeWidth="3.2" strokeLinecap="round" />
        <path d="M132 30 L102 35 L108 53 L136 48 Z" fill="#4ADE80" stroke="#0F172A" strokeWidth="2.8" strokeLinejoin="round" />
        <rect x="74" y="72" width="72" height="26" rx="11" fill="#FACC15" stroke="#0F172A" strokeWidth="3" />
        <path d="M88 72 L96 58 L124 58 L132 72 Z" fill="#FFFFFF" stroke="#0F172A" strokeWidth="3" strokeLinejoin="round" />
        <circle cx="92" cy="98" r="8" fill="#0F172A" />
        <circle cx="92" cy="98" r="3" fill="#FFFFFF" />
        <circle cx="128" cy="98" r="8" fill="#0F172A" />
        <circle cx="128" cy="98" r="3" fill="#FFFFFF" />
      </svg>
    ),
  },
];

export default function WelcomeTutorialModal({
  open,
  onClose,
}: WelcomeTutorialModalProps) {
  const [stepIndex, setStepIndex] = useState(0);
  const [direction, setDirection] = useState<'next' | 'prev'>('next');
  const [dontShowAgain, setDontShowAgain] = useState(true);

  const totalSteps = TUTORIAL_STEPS.length;
  const currentStep = TUTORIAL_STEPS[stepIndex];
  const isFirst = stepIndex === 0;
  const isLast = stepIndex === totalSteps - 1;

  useEffect(() => {
    if (!open) return;
    setStepIndex(0);
    setDirection('next');
    setDontShowAgain(true);
  }, [open]);

  const handlePrev = useCallback(() => {
    if (isFirst) return;
    setDirection('prev');
    setStepIndex((prev) => Math.max(prev - 1, 0));
  }, [isFirst]);

  const handleNext = useCallback(() => {
    if (isLast) {
      onClose(true);
      return;
    }
    setDirection('next');
    setStepIndex((prev) => Math.min(prev + 1, totalSteps - 1));
  }, [isLast, onClose, totalSteps]);

  useEffect(() => {
    if (!open) return undefined;

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        onClose(dontShowAgain);
        return;
      }

      const targetTag = (event.target as HTMLElement | null)?.tagName;
      if (targetTag === 'INPUT' || targetTag === 'TEXTAREA') return;

      if (event.key === 'ArrowRight') {
        event.preventDefault();
        if (!isLast) {
          handleNext();
        }
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault();
        if (!isFirst) {
          handlePrev();
        }
      }
    }

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [dontShowAgain, handleNext, handlePrev, isFirst, isLast, onClose, open]);

  if (!open || typeof document === 'undefined') return null;

  return createPortal(
    <div
      className="tutorial-modal-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="tutorial-modal-heading"
      onClick={() => onClose(dontShowAgain)}
    >
      <div
        className="tutorial-modal-card"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="tutorial-modal-topbar">
          <div className="tutorial-topbar-meta">
            <span className={`tutorial-step-badge ${currentStep.accentClass}`}>
              {currentStep.badge}
            </span>
            <span className="tutorial-step-counter" aria-live="polite">
              STEP {stepIndex + 1} / {totalSteps}
            </span>
          </div>
          <button
            type="button"
            className="tutorial-close-btn"
            onClick={() => onClose(dontShowAgain)}
            aria-label="スキップして閉じる"
            title="スキップして閉じる"
          >
            <svg
              width="16"
              height="16"
              viewBox="0 0 16 16"
              fill="none"
              aria-hidden="true"
            >
              <path
                d="M4 4L12 12M12 4L4 12"
                stroke="currentColor"
                strokeWidth="2.3"
                strokeLinecap="round"
              />
            </svg>
          </button>
        </div>

        <div
          key={currentStep.id}
          className={`tutorial-step-stage ${
            direction === 'prev' ? 'is-dir-prev' : 'is-dir-next'
          }`}
        >
          <div className={`tutorial-visual-frame ${currentStep.accentClass}`}>
            <div className="tutorial-visual-float">{currentStep.illustration}</div>
          </div>

          <h2 id="tutorial-modal-heading" className="tutorial-step-title">
            {currentStep.title}
          </h2>

          <p className="tutorial-step-body">{currentStep.body}</p>

          <ul className="tutorial-points-list">
            {currentStep.points.map((point, idx) => (
              <li key={point.keyword} className="tutorial-point-item">
                <span className="tutorial-point-num" aria-hidden="true">
                  {idx + 1}
                </span>
                <div className="tutorial-point-copy">
                  <strong className="tutorial-point-keyword">{point.keyword}</strong>
                  <span className="tutorial-point-detail">{point.detail}</span>
                </div>
              </li>
            ))}
          </ul>

          <p className="tutorial-step-hint">{currentStep.hint}</p>
        </div>

        <div className="tutorial-progress-block">
          <div className="tutorial-dots-row" role="tablist" aria-label="チュートリアル進捗">
            {TUTORIAL_STEPS.map((step, index) => {
              const active = index === stepIndex;
              return (
                <button
                  key={step.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  aria-label={`ステップ ${index + 1}: ${step.title}`}
                  className={`tutorial-dot${active ? ' is-active' : ''}`}
                  onClick={() => {
                    if (index === stepIndex) return;
                    setDirection(index > stepIndex ? 'next' : 'prev');
                    setStepIndex(index);
                  }}
                />
              );
            })}
          </div>
        </div>

        <label className="tutorial-dismiss-check">
          <input
            type="checkbox"
            checked={dontShowAgain}
            onChange={(event) => setDontShowAgain(event.target.checked)}
          />
          <span>次回から自動で表示しない</span>
        </label>

        <div className="tutorial-nav-actions">
          <button
            type="button"
            className="tutorial-nav-btn is-prev"
            onClick={handlePrev}
            disabled={isFirst}
          >
            ← 前へ
          </button>

          {isLast ? (
            <button
              type="button"
              className="tutorial-nav-btn is-start"
              onClick={() => onClose(true)}
            >
              さっそく始める！
            </button>
          ) : (
            <button
              type="button"
              className="tutorial-nav-btn is-next"
              onClick={handleNext}
            >
              次へ →
            </button>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
