import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import HelpTip from '../components/HelpTip';
import { googleMapsApiKey, supabase } from '../lib/supabase';
import { useAuth } from '../contexts/AuthContext';
import {
  buildGoogleMapsDirectionsUrl,
  buildGoogleMapsEmbedUrl,
  getRouteGoogleMapsUrl,
  getSafeGoogleMapsUrl,
} from '../utils/googleMaps';
import { getPrefectureName } from '../utils/prefectures';
import { getPublicPhotoUrl, isOwner } from '../utils/routeData';
import { getAuthHref, Link, navigate } from '../utils/navigation';
import type { PointType } from '../types/database';
import type { RouteDetail } from '../types/models';
import { getErrorMessage } from '../utils/errors';

const pointLabel: Record<PointType, string> = {
  start: 'スタート',
  middle: '中間',
  goal: 'ゴール',
};

export default function RouteShowPage({ id }: { id: number }) {
  const { user } = useAuth();
  const [route, setRoute] = useState<RouteDetail | null>(null);
  const [favorited, setFavorited] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [actionError, setActionError] = useState('');
  const [busy, setBusy] = useState(false);
  const [savedNotice, setSavedNotice] = useState('');
  const [activeSlide, setActiveSlide] = useState(0);
  const [selectedPhotoIndex, setSelectedPhotoIndex] = useState<number | null>(null);
  const carouselRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    try {
      const notice = window.sessionStorage.getItem('dm_route_saved_notice');
      if (notice) {
        setSavedNotice(notice);
        window.sessionStorage.removeItem('dm_route_saved_notice');
      }
    } catch {
      // ストレージ制限時は無視
    }
  }, [id]);

  const owner = useMemo(() => isOwner(route, user), [route, user]);
  const liked = useMemo(
    () => Boolean(route?.route_likes?.some((like) => like.user_id === user?.id)),
    [route, user],
  );

  const photos = useMemo(() => route?.route_photos || [], [route]);

  const loadRoute = useCallback(async () => {
    setLoading(true);
    setError('');
    setActionError('');

    if (!supabase) {
      setLoading(false);
      return;
    }

    const { data, error: fetchError } = await supabase
      .from('routes')
      .select(
        `
          *,
          route_prefectures(prefecture_code, is_main),
          route_points(point_type, label, address, sort_order),
          route_photos(id, storage_path, thumb_path, sort_order),
          route_likes(user_id)
        `,
      )
      .eq('id', id)
      .order('sort_order', {
        foreignTable: 'route_points',
        ascending: true,
      })
      .order('sort_order', {
        foreignTable: 'route_photos',
        ascending: true,
      })
      .maybeSingle();

    if (fetchError) {
      setError(fetchError.message);
      setLoading(false);
      return;
    }

    setRoute(data);
    setActiveSlide(0);

    if (user && data) {
      const { data: favData, error: favError } = await supabase
        .from('route_favorites')
        .select('id')
        .eq('route_id', id)
        .eq('user_id', user.id)
        .maybeSingle();

      if (!favError) {
        setFavorited(Boolean(favData));
      } else {
        setFavorited(false);
      }
    } else {
      setFavorited(false);
    }

    setLoading(false);
  }, [id, user]);

  useEffect(() => {
    void loadRoute();
  }, [loadRoute]);

  useEffect(() => {
    if (selectedPhotoIndex === null) return undefined;

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setSelectedPhotoIndex(null);
      } else if (event.key === 'ArrowRight' && photos.length > 1) {
        setSelectedPhotoIndex((current) =>
          current === null ? null : (current + 1) % photos.length,
        );
      } else if (event.key === 'ArrowLeft' && photos.length > 1) {
        setSelectedPhotoIndex((current) =>
          current === null ? null : (current - 1 + photos.length) % photos.length,
        );
      }
    }

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [selectedPhotoIndex, photos.length]);

  function scrollToSlide(index: number) {
    const clamped = Math.max(0, Math.min(index, photos.length - 1));
    setActiveSlide(clamped);
    if (carouselRef.current) {
      carouselRef.current.scrollTo({
        left: clamped * carouselRef.current.clientWidth,
        behavior: 'smooth',
      });
    }
  }

  function handleCarouselScroll() {
    const track = carouselRef.current;
    if (!track || track.clientWidth <= 0) return;
    const nextIndex = Math.round(track.scrollLeft / track.clientWidth);
    if (nextIndex !== activeSlide && nextIndex >= 0 && nextIndex < photos.length) {
      setActiveSlide(nextIndex);
    }
  }

  async function toggleLike() {
    if (!user) {
      navigate(getAuthHref('/login'));
      return;
    }

    if (!supabase) return;

    setBusy(true);
    setActionError('');

    try {
      const { error: updateError } = liked
        ? await supabase
            .from('route_likes')
            .delete()
            .eq('route_id', id)
            .eq('user_id', user.id)
        : await supabase.from('route_likes').insert({
            route_id: id,
            user_id: user.id,
          });
      if (updateError) throw updateError;
      await loadRoute();
    } catch (updateError) {
      setActionError(getErrorMessage(updateError, 'いいねの更新に失敗しました。'));
    } finally {
      setBusy(false);
    }
  }

  async function toggleFavorite() {
    if (!user) {
      navigate(getAuthHref('/login'));
      return;
    }

    if (!supabase) return;

    setBusy(true);
    setActionError('');

    try {
      const { error: updateError } = favorited
        ? await supabase
            .from('route_favorites')
            .delete()
            .eq('route_id', id)
            .eq('user_id', user.id)
        : await supabase.from('route_favorites').insert({
            route_id: id,
            user_id: user.id,
          });
      if (updateError) throw updateError;
      setFavorited(!favorited);
    } catch (updateError) {
      setActionError(
        getErrorMessage(updateError, 'お気に入りの更新に失敗しました。'),
      );
    } finally {
      setBusy(false);
    }
  }

  async function deleteRoute() {
    if (!owner || !window.confirm('本当に削除しますか？')) return;
    if (!supabase) return;

    setBusy(true);
    const { error: deleteError } = await supabase
      .from('routes')
      .delete()
      .eq('id', id);

    setBusy(false);

    if (deleteError) {
      setError(deleteError.message);
      return;
    }

    navigate('/routes');
  }

  if (loading) return <section className="panel">投稿を読み込んでいます...</section>;
  if (error) return <p className="error">{error}</p>;
  if (!route) return <section className="panel">投稿が見つかりません。</section>;

  const subPrefectures =
    route.route_prefectures
      ?.filter((prefecture) => !prefecture.is_main)
      .map((prefecture) => getPrefectureName(prefecture.prefecture_code)) || [];
  const googleMapsDirectionsUrl = buildGoogleMapsDirectionsUrl(route);
  const googleMapsSharedUrl = getSafeGoogleMapsUrl(route.google_maps_url);
  const isUrlRegisteredRoute = Boolean(googleMapsSharedUrl);
  const manualMapsUrl =
    googleMapsDirectionsUrl || getRouteGoogleMapsUrl(route);
  const googleMapsEmbedUrl = buildGoogleMapsEmbedUrl(
    route,
    googleMapsApiKey,
  );
  const selectedPhotoUrl =
    selectedPhotoIndex !== null && photos[selectedPhotoIndex]
      ? getPublicPhotoUrl(photos[selectedPhotoIndex].storage_path)
      : null;

  return (
    <article className="route-detail-page">
      {savedNotice && (
        <p className="success" role="status">
          {savedNotice}
        </p>
      )}
      <div className="detail-header">
        <div className="detail-title-block">
          <div className="heading-with-help">
            <h1>{route.title}</h1>
            <HelpTip
              title="投稿詳細ページ"
              description="ドライブコースの写真・解説・ルート地点・Googleマップ経路をまとめて確認できるページです。"
              usage="「★ お気に入り」で自分用の保存、「♥ いいね」で投稿の応援ができます。ご自身の投稿の場合は「編集」「削除」も行えます。"
            />
          </div>
          <p className="meta">
            投稿日：{new Date(route.created_at).toLocaleString('ja-JP')}
          </p>
        </div>
        <div className="actions detail-actions">
          <button
            type="button"
            onClick={toggleFavorite}
            disabled={busy}
            className={`favorite-star-btn ${favorited ? 'is-active' : ''}`}
            aria-pressed={favorited}
          >
            <span className="favorite-star-icon" aria-hidden="true">
              {favorited ? '★' : '☆'}
            </span>
            <span>{favorited ? 'お気に入り済み' : 'お気に入り'}</span>
          </button>
          <button
            type="button"
            onClick={toggleLike}
            disabled={busy}
            className={`like-heart-btn ${liked ? 'is-active' : ''}`}
            aria-pressed={liked}
          >
            <svg
              className="like-heart-icon"
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill={liked ? 'currentColor' : 'none'}
              aria-hidden="true"
            >
              <path
                d="M12 20.5C12 20.5 4 14.9 4 9.2C4 6.4 6.2 4.3 8.8 4.3C10.4 4.3 11.4 5.1 12 6.2C12.6 5.1 13.6 4.3 15.2 4.3C17.8 4.3 20 6.4 20 9.2C20 14.9 12 20.5 12 20.5Z"
                stroke="currentColor"
                strokeWidth="2.4"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
            <span>{liked ? 'いいね済み' : 'いいね'}</span>
          </button>
          {owner && (
            <>
              <Link href={`/routes/${id}/edit`} className="button secondary">
                編集
              </Link>
              <button
                type="button"
                onClick={deleteRoute}
                disabled={busy}
                className="danger-button"
              >
                削除
              </button>
            </>
          )}
        </div>
      </div>

      {actionError && (
        <p className="error" role="alert">
          {actionError}
        </p>
      )}

      <div className="detail-grid">
        <div className="stack">
          <section className="panel">
            <div className="heading-with-help section-heading-with-help">
              <h2>写真</h2>
              <HelpTip
                title="写真ギャラリー"
                description="このドライブコースで撮影された写真の一覧です。"
                usage="左右の矢印やスワイプで写真を切り替え、写真をクリックすると大きなサイズで拡大表示できます。"
              />
            </div>
            {photos.length ? (
              <div className="photo-carousel">
                <div className="photo-carousel-frame">
                  <div
                    ref={carouselRef}
                    className="photo-carousel-track"
                    onScroll={handleCarouselScroll}
                  >
                    {photos.map((photo, index) => (
                      <div key={photo.id} className="photo-carousel-slide">
                        <button
                          type="button"
                          className="photo-modal-trigger photo-carousel-trigger"
                          onClick={() => setSelectedPhotoIndex(index)}
                          aria-label={`写真 ${index + 1} を拡大表示`}
                        >
                          <img
                            src={getPublicPhotoUrl(photo.storage_path)}
                            alt={`${route.title}の写真 ${index + 1}`}
                            loading="lazy"
                            className="photo-carousel-img"
                          />
                        </button>
                      </div>
                    ))}
                  </div>

                  {photos.length > 1 && (
                    <>
                      <button
                        type="button"
                        className="carousel-nav-btn carousel-prev"
                        onClick={() =>
                          scrollToSlide(
                            (activeSlide - 1 + photos.length) % photos.length,
                          )
                        }
                        aria-label="前の写真へ"
                      >
                        <svg
                          width="20"
                          height="20"
                          viewBox="0 0 24 24"
                          fill="none"
                          aria-hidden="true"
                        >
                          <path
                            d="M14.5 5.5L8 12L14.5 18.5"
                            stroke="currentColor"
                            strokeWidth="2.8"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          />
                        </svg>
                      </button>
                      <button
                        type="button"
                        className="carousel-nav-btn carousel-next"
                        onClick={() =>
                          scrollToSlide((activeSlide + 1) % photos.length)
                        }
                        aria-label="次の写真へ"
                      >
                        <svg
                          width="20"
                          height="20"
                          viewBox="0 0 24 24"
                          fill="none"
                          aria-hidden="true"
                        >
                          <path
                            d="M9.5 5.5L16 12L9.5 18.5"
                            stroke="currentColor"
                            strokeWidth="2.8"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          />
                        </svg>
                      </button>
                      <div className="carousel-counter" aria-live="polite">
                        {activeSlide + 1} / {photos.length}
                      </div>
                    </>
                  )}
                </div>

                {photos.length > 1 && (
                  <div className="carousel-dots" role="tablist" aria-label="写真の選択">
                    {photos.map((photo, index) => (
                      <button
                        key={photo.id}
                        type="button"
                        role="tab"
                        aria-selected={index === activeSlide}
                        aria-label={`写真 ${index + 1}`}
                        className={`carousel-dot ${index === activeSlide ? 'is-active' : ''}`}
                        onClick={() => scrollToSlide(index)}
                      />
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <p className="meta">写真は登録されていません。</p>
            )}
          </section>

          <section className="panel">
            <div className="heading-with-help section-heading-with-help">
              <h2>説明</h2>
              <HelpTip
                title="説明"
                description="投稿者が紹介しているコースの見どころやドライブのポイントです。"
              />
            </div>
            <p className="pre-line">
              {route.description || '説明は未入力です。'}
            </p>
          </section>

          <section className="panel google-maps-panel">
            <div className="heading-with-help section-heading-with-help">
              <h2 className="google-maps-title">経路情報</h2>
              <HelpTip
                title="経路情報"
                description={
                  isUrlRegisteredRoute
                    ? 'Googleマップの共有URLから登録されたドライブ経路情報です。'
                    : '投稿者が手動で入力したスタート地点・中間地点・ゴール地点の経路情報です。'
                }
                usage={
                  isUrlRegisteredRoute
                    ? '「Googleマップで登録地点を表示」ボタンを押すと、別タブでGoogleマップが開き、実際のルートを確認できます。'
                    : '登録された地点一覧とあわせて「手動入力した登録地点を表示」ボタンを押すと、別タブでGoogleマップが開きます。'
                }
              />
            </div>

            {isUrlRegisteredRoute ? (
              <div className="route-info-url-block">
                <p className="meta route-info-mode-note">
                  Googleマップの共有URLで登録されたコースです。下のボタンから登録地点・ルートを確認できます。
                </p>
                <div className="route-info-url-action">
                  <a
                    href={googleMapsSharedUrl}
                    className="button route-info-primary-btn"
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    🗺️ Googleマップで登録地点を表示
                  </a>
                </div>
              </div>
            ) : (
              <div className="route-info-manual-block">
                <p className="meta route-info-mode-note">
                  手動入力で登録されたルート地点一覧です。
                </p>
                {route.route_points?.length ? (
                  <ol className="point-list">
                    {route.route_points.map((point, index) => (
                      <li key={`${point.point_type}-${index}`}>
                        <strong>{pointLabel[point.point_type] || '地点'}:</strong>{' '}
                        {point.label || pointLabel[point.point_type] || '地点'}
                        <div className="meta">
                          {point.address || '住所未入力'}
                        </div>
                      </li>
                    ))}
                  </ol>
                ) : (
                  <p className="meta">経路情報は登録されていません。</p>
                )}
                {manualMapsUrl && (
                  <div className="actions route-info-manual-actions">
                    <a
                      href={manualMapsUrl}
                      className="button"
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      🗺️ 手動入力した登録地点を表示
                    </a>
                  </div>
                )}
              </div>
            )}

            {googleMapsEmbedUrl && (
              <div className="google-maps-embed">
                <iframe
                  title={`${route.title}の経路情報`}
                  src={googleMapsEmbedUrl}
                  loading="lazy"
                  referrerPolicy="no-referrer-when-downgrade"
                  allowFullScreen
                />
              </div>
            )}
          </section>
        </div>

        <aside className="panel">
          <div className="heading-with-help section-heading-with-help">
            <h2>情報</h2>
            <HelpTip
              title="基本情報"
              description="このルートの概要・メイン都道府県・サブ都道府県・住所・目的地サイトをまとめたカードです。"
            />
          </div>
          <dl className="info-list">
            <dt>概要</dt>
            <dd>{route.summary || '未入力'}</dd>
            <dt>メイン都道府県</dt>
            <dd>{getPrefectureName(route.prefecture_code)}</dd>
            <dt>サブ都道府県</dt>
            <dd>{subPrefectures.length ? subPrefectures.join('、') : '未入力'}</dd>
            <dt>住所</dt>
            <dd>{route.address || '未入力'}</dd>
            <dt>目的地サイト</dt>
            <dd>
              {route.site_url ? (
                <a href={route.site_url} target="_blank" rel="noreferrer">
                  サイトを開く
                </a>
              ) : (
                '未入力'
              )}
            </dd>
          </dl>
        </aside>
      </div>

      {selectedPhotoUrl && (
        <div
          className="photo-modal"
          role="dialog"
          aria-modal="true"
          aria-label="写真の拡大表示"
          onClick={() => setSelectedPhotoIndex(null)}
        >
          <div
            className="photo-modal-content"
            onClick={(event) => event.stopPropagation()}
          >
            <button
              type="button"
              className="photo-modal-close"
              onClick={() => setSelectedPhotoIndex(null)}
              aria-label="閉じる"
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
            {photos.length > 1 && selectedPhotoIndex !== null && (
              <>
                <button
                  type="button"
                  className="carousel-nav-btn carousel-prev modal-nav"
                  onClick={() =>
                    setSelectedPhotoIndex(
                      (selectedPhotoIndex - 1 + photos.length) % photos.length,
                    )
                  }
                  aria-label="前の写真へ"
                >
                  <svg
                    width="20"
                    height="20"
                    viewBox="0 0 24 24"
                    fill="none"
                    aria-hidden="true"
                  >
                    <path
                      d="M14.5 5.5L8 12L14.5 18.5"
                      stroke="currentColor"
                      strokeWidth="2.8"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                </button>
                <button
                  type="button"
                  className="carousel-nav-btn carousel-next modal-nav"
                  onClick={() =>
                    setSelectedPhotoIndex((selectedPhotoIndex + 1) % photos.length)
                  }
                  aria-label="次の写真へ"
                >
                  <svg
                    width="20"
                    height="20"
                    viewBox="0 0 24 24"
                    fill="none"
                    aria-hidden="true"
                  >
                    <path
                      d="M9.5 5.5L16 12L9.5 18.5"
                      stroke="currentColor"
                      strokeWidth="2.8"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                </button>
              </>
            )}
            <img src={selectedPhotoUrl} alt="" />
          </div>
        </div>
      )}
    </article>
  );
}

