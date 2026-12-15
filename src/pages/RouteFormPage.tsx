import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from 'react';
import AuthGuard from '../components/AuthGuard';
import HelpTip from '../components/HelpTip';
import PrefectureSelect from '../components/PrefectureSelect';
import { useAuth } from '../contexts/AuthContext';
import { storageBucket, supabase } from '../lib/supabase';
import {
  expandShortenedGoogleMapsUrl,
  isGoogleMapsUrl,
  normalizeGoogleMapsUrlInput,
  parseCoordinateText,
  parseGoogleMapsMetadataFallback,
  parseGoogleMapsRouteUrl,
  type ParsedGoogleMapsRoute,
  type ParsedRoutePointInfo,
} from '../utils/googleMaps';
import {
  lookupAddressByPlaceName,
  lookupAddressByPostalCode,
  reverseGeocodeToJapaneseAddress,
} from '../utils/addressLookup';
import { getPrefectureName, prefectures } from '../utils/prefectures';
import { getPublicPhotoUrl, isOwner, normalizeMiddlePoints } from '../utils/routeData';
import { navigate } from '../utils/navigation';
import { getErrorMessage } from '../utils/errors';
import type { TablesInsert } from '../types/database';
import type {
  MiddlePointInput,
  RouteDetailPhoto,
} from '../types/models';

export interface RouteFormValues {
  title: string;
  summary: string;
  description: string;
  address: string;
  siteUrl: string;
  googleMapsUrl: string;
  prefectureCode: string;
  subPrefectureCodes: string[];
  startLabel: string;
  startAddress: string;
  middlePoints: MiddlePointInput[];
  goalLabel: string;
  goalAddress: string;
}

const emptyForm: RouteFormValues = {
  title: '',
  summary: '',
  description: '',
  address: '',
  siteUrl: '',
  googleMapsUrl: '',
  prefectureCode: '',
  subPrefectureCodes: [],
  startLabel: '',
  startAddress: '',
  middlePoints: [],
  goalLabel: '',
  goalAddress: '',
};

const ROUTE_CREATE_DRAFT_KEY = 'drive_mapping_route_create_draft_v1';
const ROUTE_EDIT_DRAFT_PREFIX = 'drive_mapping_route_edit_draft_v1_';

interface StoredRouteDraft {
  form: RouteFormValues;
  urlLocked: boolean;
  updatedAt: number;
}

function getDraftStorage(isEditMode: boolean): Storage | null {
  if (typeof window === 'undefined') return null;
  try {
    return isEditMode ? window.sessionStorage : window.localStorage;
  } catch {
    return null;
  }
}

function getDraftStorageKey(isEditMode: boolean, routeId?: number): string | null {
  if (!isEditMode) return ROUTE_CREATE_DRAFT_KEY;
  if (routeId === undefined) return null;
  return `${ROUTE_EDIT_DRAFT_PREFIX}${routeId}`;
}

function sanitizeMiddlePoints(raw: unknown): MiddlePointInput[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    return [];
  }
  return raw.map((item) => {
    const obj =
      item && typeof item === 'object'
        ? (item as Record<string, unknown>)
        : {};
    return {
      label: typeof obj.label === 'string' ? obj.label : '',
      address: typeof obj.address === 'string' ? obj.address : '',
    };
  });
}

function sanitizeRouteFormValues(raw: unknown): RouteFormValues {
  const obj =
    raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  return {
    title: typeof obj.title === 'string' ? obj.title : '',
    summary: typeof obj.summary === 'string' ? obj.summary : '',
    description: typeof obj.description === 'string' ? obj.description : '',
    address: typeof obj.address === 'string' ? obj.address : '',
    siteUrl: typeof obj.siteUrl === 'string' ? obj.siteUrl : '',
    googleMapsUrl: typeof obj.googleMapsUrl === 'string' ? obj.googleMapsUrl : '',
    prefectureCode:
      typeof obj.prefectureCode === 'string' ? obj.prefectureCode : '',
    subPrefectureCodes: Array.isArray(obj.subPrefectureCodes)
      ? obj.subPrefectureCodes.filter(
          (item): item is string => typeof item === 'string' && Boolean(item),
        )
      : [],
    startLabel: typeof obj.startLabel === 'string' ? obj.startLabel : '',
    startAddress: typeof obj.startAddress === 'string' ? obj.startAddress : '',
    middlePoints: sanitizeMiddlePoints(obj.middlePoints),
    goalLabel: typeof obj.goalLabel === 'string' ? obj.goalLabel : '',
    goalAddress: typeof obj.goalAddress === 'string' ? obj.goalAddress : '',
  };
}

function hasAnyFormContent(values: RouteFormValues): boolean {
  if (
    values.title.trim() ||
    values.summary.trim() ||
    values.description.trim() ||
    values.address.trim() ||
    values.siteUrl.trim() ||
    values.googleMapsUrl.trim() ||
    values.prefectureCode ||
    values.subPrefectureCodes.length > 0 ||
    values.startLabel.trim() ||
    values.startAddress.trim() ||
    values.goalLabel.trim() ||
    values.goalAddress.trim()
  ) {
    return true;
  }

  return values.middlePoints.some(
    (point) => Boolean(point.label.trim() || point.address.trim()),
  );
}

function readDraftPayload(
  isEditMode: boolean,
  routeId?: number,
): StoredRouteDraft | null {
  const storage = getDraftStorage(isEditMode);
  const key = getDraftStorageKey(isEditMode, routeId);
  if (!storage || !key) return null;

  try {
    const raw = storage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const candidateForm =
      parsed && typeof parsed === 'object' && 'form' in parsed
        ? sanitizeRouteFormValues(parsed.form)
        : sanitizeRouteFormValues(parsed);

    if (!hasAnyFormContent(candidateForm)) {
      return null;
    }

    const updatedAt =
      parsed && typeof parsed.updatedAt === 'number' ? parsed.updatedAt : Date.now();
    const urlLocked =
      parsed && typeof parsed.urlLocked === 'boolean' ? parsed.urlLocked : false;
    return { form: candidateForm, urlLocked, updatedAt };
  } catch {
    return null;
  }
}

function writeDraftPayload(
  isEditMode: boolean,
  routeId: number | undefined,
  values: RouteFormValues,
  urlLocked: boolean,
): number | null {
  const storage = getDraftStorage(isEditMode);
  const key = getDraftStorageKey(isEditMode, routeId);
  if (!storage || !key) return null;

  try {
    if (!hasAnyFormContent(values)) {
      storage.removeItem(key);
      return null;
    }
    const updatedAt = Date.now();
    const payload: StoredRouteDraft = { form: values, urlLocked, updatedAt };
    storage.setItem(key, JSON.stringify(payload));
    return updatedAt;
  } catch {
    return null;
  }
}

function clearDraftPayload(isEditMode: boolean, routeId?: number): void {
  const storage = getDraftStorage(isEditMode);
  const key = getDraftStorageKey(isEditMode, routeId);
  if (!storage || !key) return;
  try {
    storage.removeItem(key);
  } catch {
    // ストレージアクセス制限時は無視
  }
}

function safeStorageName(file: File): string {
  const extension = file.name.includes('.')
    ? file.name.split('.').pop()?.toLowerCase() || 'jpg'
    : 'jpg';
  const token =
    typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  return `${token}.${extension}`;
}

function buildPointRows(
  routeId: number,
  form: RouteFormValues,
): TablesInsert<'route_points'>[] {
  const rows: TablesInsert<'route_points'>[] = [];

  if (form.startLabel.trim() || form.startAddress.trim()) {
    rows.push({
      route_id: routeId,
      point_type: 'start',
      label: form.startLabel.trim() || 'スタート',
      address: form.startAddress.trim() || null,
      sort_order: 0,
    });
  }

  normalizeMiddlePoints(form.middlePoints).forEach((point, index) => {
    rows.push({
      route_id: routeId,
      point_type: 'middle',
      label: point.label.trim() || '中間地点',
      address: point.address.trim() || null,
      sort_order: index + 1,
    });
  });

  if (form.goalLabel.trim() || form.goalAddress.trim()) {
    rows.push({
      route_id: routeId,
      point_type: 'goal',
      label: form.goalLabel.trim() || 'ゴール',
      address: form.goalAddress.trim() || null,
      sort_order: 999,
    });
  }

  return rows;
}

export interface RouteFormPageProps {
  mode: 'create' | 'edit';
  id?: number;
}

interface PointAddressAutofillProps {
  pointLabel: string;
  disabled?: boolean;
  onApplyAddress: (address: string, prefectureCode: string) => void;
}

function PointAddressAutofill({
  pointLabel,
  disabled = false,
  onApplyAddress,
}: PointAddressAutofillProps) {
  const [postalCode, setPostalCode] = useState('');
  const [lookupLoading, setLookupLoading] = useState<'geo' | 'postal' | null>(null);
  const [lookupMessage, setLookupMessage] = useState('');
  const [lookupError, setLookupError] = useState('');

  function handleCurrentLocation() {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setLookupError('お使いのブラウザは現在地取得に対応していません。');
      return;
    }

    setLookupLoading('geo');
    setLookupError('');
    setLookupMessage('');

    navigator.geolocation.getCurrentPosition(
      async (position) => {
        try {
          const result = await reverseGeocodeToJapaneseAddress(
            position.coords.latitude,
            position.coords.longitude,
          );
          onApplyAddress(result.address, result.prefectureCode);
          setLookupMessage('現在地から住所を自動入力しました。');
        } catch (lookupErr) {
          setLookupError(
            getErrorMessage(lookupErr, '現在地から住所を取得できませんでした。'),
          );
        } finally {
          setLookupLoading(null);
        }
      },
      (geoError) => {
        setLookupLoading(null);
        if (geoError.code === geoError.PERMISSION_DENIED) {
          setLookupError(
            '位置情報の利用が許可されていません。ブラウザの設定をご確認ください。',
          );
        } else {
          setLookupError('現在地の取得に失敗しました。');
        }
      },
      { enableHighAccuracy: false, timeout: 10000, maximumAge: 60000 },
    );
  }

  async function handlePostalCodeLookup() {
    setLookupLoading('postal');
    setLookupError('');
    setLookupMessage('');
    try {
      const result = await lookupAddressByPostalCode(postalCode);
      onApplyAddress(result.address, result.prefectureCode);
      setLookupMessage('郵便番号から住所を自動入力しました。');
    } catch (lookupErr) {
      setLookupError(
        getErrorMessage(lookupErr, '郵便番号からの住所取得に失敗しました。'),
      );
    } finally {
      setLookupLoading(null);
    }
  }

  return (
    <div className="point-autofill-section">
      <div className="address-autofill-bar">
        <button
          type="button"
          className="address-autofill-btn"
          onClick={handleCurrentLocation}
          disabled={disabled || lookupLoading !== null}
        >
          {lookupLoading === 'geo' ? '現在地を取得中...' : '📍 現在地を取得'}
        </button>

        <div className="postal-lookup-row">
          <input
            type="text"
            inputMode="numeric"
            maxLength={8}
            value={postalCode}
            disabled={disabled || lookupLoading !== null}
            onChange={(event) => setPostalCode(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                if (!disabled && postalCode.trim() && lookupLoading === null) {
                  void handlePostalCodeLookup();
                }
              }
            }}
            placeholder="郵便番号 (例: 100-0001)"
            aria-label={`${pointLabel}の郵便番号`}
          />
          <button
            type="button"
            className="address-autofill-btn"
            onClick={() => void handlePostalCodeLookup()}
            disabled={disabled || lookupLoading !== null || !postalCode.trim()}
          >
            {lookupLoading === 'postal'
              ? '検索中...'
              : '📮 郵便番号から住所を取得'}
          </button>
        </div>
      </div>

      {lookupMessage && (
        <p className="success address-status-msg">{lookupMessage}</p>
      )}
      {lookupError && (
        <p className="error address-status-msg">{lookupError}</p>
      )}
    </div>
  );
}

export default function RouteFormPage({ mode, id }: RouteFormPageProps) {
  const isEditMode = mode === 'edit';
  const { user } = useAuth();

  const [initialDraft] = useState<StoredRouteDraft | null>(() =>
    readDraftPayload(isEditMode, id),
  );
  const [form, setForm] = useState<RouteFormValues>(() =>
    initialDraft ? initialDraft.form : emptyForm,
  );
  const [middlePointKeys, setMiddlePointKeys] = useState<string[]>(() =>
    initialDraft
      ? initialDraft.form.middlePoints.map((_, idx) => `middle-point-init-${idx}`)
      : [],
  );
  const [files, setFiles] = useState<File[]>([]);
  const [existingPhotos, setExistingPhotos] = useState<RouteDetailPhoto[]>([]);
  const [deletePhotoIds, setDeletePhotoIds] = useState<number[]>([]);
  const [loading, setLoading] = useState(isEditMode);
  const [submitting, setSubmitting] = useState(false);
  const [submitAttempted, setSubmitAttempted] = useState(false);
  const [error, setError] = useState('');
  const [notOwner, setNotOwner] = useState(false);

  const [hasSavedDraft, setHasSavedDraft] = useState<boolean>(() =>
    Boolean(initialDraft),
  );
  const [draftNotice, setDraftNotice] = useState('');
  const [urlLocked, setUrlLocked] = useState<boolean>(() =>
    Boolean(initialDraft?.urlLocked),
  );
  const [applyingMapsUrl, setApplyingMapsUrl] = useState(false);
  const [mapsApplyStatus, setMapsApplyStatus] = useState<
    'success' | 'notice' | 'warning' | null
  >(null);
  const [mapsApplyMessage, setMapsApplyMessage] = useState('');

  const middleKeySeqRef = useRef(0);
  const middlePointKeysRef = useRef<string[]>(middlePointKeys);
  const formRef = useRef<RouteFormValues>(form);
  const urlLockedRef = useRef<boolean>(urlLocked);
  const lastSavedAtRef = useRef<number>(initialDraft?.updatedAt ?? 0);
  const isDirtyRef = useRef<boolean>(Boolean(initialDraft));
  const suppressNextAutoSaveRef = useRef<boolean>(false);

  const pageTitle = isEditMode ? '投稿編集' : '投稿作成';

  const hasStartPoint = Boolean(form.startLabel.trim() || form.startAddress.trim());
  const hasGoalPoint = Boolean(form.goalLabel.trim() || form.goalAddress.trim());

  const parsedGoogleMaps: ParsedGoogleMapsRoute = useMemo(
    () => parseGoogleMapsRouteUrl(form.googleMapsUrl),
    [form.googleMapsUrl],
  );

  const remainingPhotoCount = useMemo(
    () => existingPhotos.length - deletePhotoIds.length + files.length,
    [deletePhotoIds.length, existingPhotos.length, files.length],
  );

  const visibleExistingPhotos = useMemo(
    () => existingPhotos.filter((photo) => !deletePhotoIds.includes(photo.id)),
    [existingPhotos, deletePhotoIds],
  );

  const filePreviews = useMemo(
    () =>
      files.map((file, index) => ({
        key: `${file.name}-${file.size}-${file.lastModified}-${index}`,
        name: file.name,
        url: URL.createObjectURL(file),
      })),
    [files],
  );

  useEffect(() => {
    return () => {
      filePreviews.forEach((preview) => URL.revokeObjectURL(preview.url));
    };
  }, [filePreviews]);

  const createMiddlePointKey = useCallback((): string => {
    middleKeySeqRef.current += 1;
    return `middle-point-${middleKeySeqRef.current}`;
  }, []);

  const syncMiddlePointKeys = useCallback((nextKeys: string[]) => {
    middlePointKeysRef.current = nextKeys;
    setMiddlePointKeys(nextKeys);
  }, []);

  // 入力が変更されるたびにリアルタイムで自動保存
  useEffect(() => {
    formRef.current = form;
    urlLockedRef.current = urlLocked;

    if (isEditMode && loading) return;
    if (suppressNextAutoSaveRef.current) {
      suppressNextAutoSaveRef.current = false;
      return;
    }
    if (isEditMode && !isDirtyRef.current) return;

    if (hasAnyFormContent(form)) {
      const savedAt = writeDraftPayload(isEditMode, id, form, urlLocked);
      if (savedAt !== null) {
        lastSavedAtRef.current = savedAt;
      }
      setHasSavedDraft(true);
    } else {
      clearDraftPayload(isEditMode, id);
      lastSavedAtRef.current = 0;
      setHasSavedDraft(false);
    }
  }, [form, urlLocked, isEditMode, id, loading]);

  // 別アプリ・別タブへの移動時のフラッシュ保存と、復帰時の自動復元
  useEffect(() => {
    function flushDraftToStorage() {
      if (isEditMode && loading) return;
      if (isEditMode && !isDirtyRef.current) return;
      if (suppressNextAutoSaveRef.current) return;

      const current = formRef.current;
      if (hasAnyFormContent(current)) {
        const savedAt = writeDraftPayload(
          isEditMode,
          id,
          current,
          urlLockedRef.current,
        );
        if (savedAt !== null) {
          lastSavedAtRef.current = savedAt;
        }
      }
    }

    function restoreDraftIfNeeded() {
      if (isEditMode && loading) return;
      const saved = readDraftPayload(isEditMode, id);
      if (!saved) return;

      const currentEmpty = !hasAnyFormContent(formRef.current);
      if (currentEmpty || saved.updatedAt > lastSavedAtRef.current) {
        lastSavedAtRef.current = saved.updatedAt;
        isDirtyRef.current = true;
        formRef.current = saved.form;
        urlLockedRef.current = saved.urlLocked;
        setForm(saved.form);
        setUrlLocked(saved.urlLocked);
        syncMiddlePointKeys(
          saved.form.middlePoints.map(() => createMiddlePointKey()),
        );
        setHasSavedDraft(true);
      }
    }

    function handleVisibilityChange() {
      if (document.visibilityState === 'hidden') {
        flushDraftToStorage();
      } else if (document.visibilityState === 'visible') {
        restoreDraftIfNeeded();
      }
    }

    function handleFocusOrShow() {
      restoreDraftIfNeeded();
    }

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('focus', handleFocusOrShow);
    window.addEventListener('pageshow', handleFocusOrShow);
    window.addEventListener('pagehide', flushDraftToStorage);
    window.addEventListener('beforeunload', flushDraftToStorage);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('focus', handleFocusOrShow);
      window.removeEventListener('pageshow', handleFocusOrShow);
      window.removeEventListener('pagehide', flushDraftToStorage);
      window.removeEventListener('beforeunload', flushDraftToStorage);
    };
  }, [createMiddlePointKey, id, isEditMode, loading, syncMiddlePointKeys]);

  function handleRemoveNewFile(targetIndex: number) {
    setFiles((current) => current.filter((_, index) => index !== targetIndex));
  }

  function updateField<Field extends keyof RouteFormValues>(
    field: Field,
    value: RouteFormValues[Field],
  ) {
    isDirtyRef.current = true;
    setDraftNotice('');
    setForm((current) => ({ ...current, [field]: value }));
  }

  const hasMainPrefecture = Boolean(form.prefectureCode);

  function handleMainPrefectureChange(nextCode: string) {
    isDirtyRef.current = true;
    setDraftNotice('');
    setForm((current) => ({
      ...current,
      prefectureCode: nextCode,
      subPrefectureCodes: nextCode
        ? current.subPrefectureCodes.filter((code) => code !== nextCode)
        : [],
    }));
  }

  function toggleSubPrefecture(code: string) {
    if (!form.prefectureCode || code === form.prefectureCode) return;
    isDirtyRef.current = true;
    setDraftNotice('');
    setForm((current) => {
      const exists = current.subPrefectureCodes.includes(code);
      return {
        ...current,
        subPrefectureCodes: exists
          ? current.subPrefectureCodes.filter((item) => item !== code)
          : [...current.subPrefectureCodes, code],
      };
    });
  }

  async function fillMissingAddress(point: ParsedRoutePointInfo): Promise<ParsedRoutePointInfo> {
    if (point.address || !point.label || /^(現在地|自分の現在地|your location|my location)$/i.test(point.label)) {
      return point;
    }
    try {
      const isCoordinate = Boolean(parseCoordinateText(point.label));
      const geo = point.coords
        ? await reverseGeocodeToJapaneseAddress(point.coords.lat, point.coords.lng, isCoordinate)
        : await lookupAddressByPlaceName(point.label);
      return {
        ...point,
        label: isCoordinate ? geo.name || geo.address : point.label,
        address: geo.address,
        prefectureCode: geo.prefectureCode || point.prefectureCode,
      };
    } catch {
      return point;
    }
  }

  async function handleUseGoogleMapsUrl() {
    if (applyingMapsUrl || submitting) return;
    const rawInput = form.googleMapsUrl.trim();
    const normalizedUrl = normalizeGoogleMapsUrlInput(rawInput);
    setMapsApplyMessage('');
    setMapsApplyStatus(null);

    if (!rawInput) {
      setMapsApplyStatus('warning');
      setMapsApplyMessage(
        'GoogleマップのURLを入力してから「使用する（ルート情報を反映）」ボタンを押してください。',
      );
      return;
    }

    let parsed = parseGoogleMapsRouteUrl(normalizedUrl);
    if (!parsed.isValidGoogleMapsUrl) {
      setMapsApplyStatus('warning');
      setMapsApplyMessage(
        '有効なGoogleマップのHTTPS URLを入力してください（https://www.google.com/maps/... または https://maps.app.goo.gl/...）。',
      );
      return;
    }

    setApplyingMapsUrl(true);

    try {
      let ogTitle = '';
      let ogDescription = '';

      if (parsed.isShortenedUrl) {
        try {
          const expanded = await expandShortenedGoogleMapsUrl(normalizedUrl);
          ogTitle = expanded.ogTitle;
          ogDescription = expanded.ogDescription;
          parsed = parseGoogleMapsRouteUrl(expanded.expandedUrl);
        } catch (expandErr) {
          setMapsApplyStatus('warning');
          setMapsApplyMessage(
            getErrorMessage(
              expandErr,
              '短縮URLの展開に失敗しました。Googleマップの長いURLを貼り付けるか、下の欄から手動で入力してください。',
            ),
          );
          return;
        }

        if (!parsed.isValidGoogleMapsUrl || parsed.isShortenedUrl) {
          setMapsApplyStatus('warning');
          setMapsApplyMessage(
            '短縮URLからルート情報を展開できませんでした。Googleマップのルート画面からURLをコピーし直すか、下の欄に手動で入力してください。',
          );
          return;
        }
      }

      let resolvedStartPoint = parsed.startPoint;
      let resolvedGoalPoint = parsed.goalPoint;
      const resolvedWaypoints: ParsedRoutePointInfo[] = [];

      if ((!resolvedStartPoint || !resolvedGoalPoint) && (ogTitle || ogDescription)) {
        const metaFallback = parseGoogleMapsMetadataFallback(
          ogTitle,
          ogDescription,
        );
        if (!resolvedStartPoint && metaFallback.startPoint) {
          resolvedStartPoint = metaFallback.startPoint;
        }
        if (!resolvedGoalPoint && metaFallback.goalPoint) {
          resolvedGoalPoint = metaFallback.goalPoint;
        }
      }

      if (!resolvedGoalPoint && parsed.destinationCoords) {
        resolvedGoalPoint = {
          label: `${parsed.destinationCoords.lat},${parsed.destinationCoords.lng}`,
          address: '',
          prefectureCode: '',
          coords: parsed.destinationCoords,
        };
      }

      const needsAddress = [resolvedStartPoint, ...parsed.waypointPoints, resolvedGoalPoint]
        .some(point => point && !point.address);
      if (resolvedStartPoint) resolvedStartPoint = await fillMissingAddress(resolvedStartPoint);
      for (const wp of parsed.waypointPoints) {
        resolvedWaypoints.push(await fillMissingAddress(wp));
      }
      if (resolvedGoalPoint) resolvedGoalPoint = await fillMissingAddress(resolvedGoalPoint);

      // A newer draft can be restored while the Maps request is still running.
      if (formRef.current.googleMapsUrl !== form.googleMapsUrl) return;
      const hasResolvedStart = Boolean(
        resolvedStartPoint &&
          (resolvedStartPoint.label.trim() || resolvedStartPoint.address.trim()),
      );
      const hasResolvedGoal = Boolean(
        resolvedGoalPoint &&
          (resolvedGoalPoint.label.trim() || resolvedGoalPoint.address.trim()),
      );

      if (!hasResolvedStart && !hasResolvedGoal && resolvedWaypoints.length === 0) {
        setMapsApplyStatus('warning');
        setMapsApplyMessage(
          'URLから実際のスタート地点・ゴール地点の情報を読み取れませんでした。出発地と到着地を指定したGoogleマップのルートURLを貼り付けるか、下の欄から手動で入力してください。',
        );
        return;
      }

      const nextMiddleKeys = resolvedWaypoints.map(() => createMiddlePointKey());

      isDirtyRef.current = true;
      setDraftNotice('');

      const prefCandidates = [
        resolvedGoalPoint?.prefectureCode,
        ...resolvedWaypoints.map((wp) => wp.prefectureCode),
        resolvedStartPoint?.prefectureCode,
        parsed.detectedPrefectureCode,
      ].filter((code): code is string => Boolean(code));

      const mainPref = prefCandidates[0] || '';
      const subPrefs = Array.from(
        new Set([
          ...prefCandidates.filter((code) => code !== mainPref),
          ...parsed.detectedSubPrefectureCodes.filter((code) => code !== mainPref),
        ]),
      );

      setForm((current) => {
        const next: RouteFormValues = {
          ...current,
          googleMapsUrl: normalizedUrl || current.googleMapsUrl,
        };

        if (resolvedStartPoint) {
          next.startLabel = resolvedStartPoint.label;
          next.startAddress = resolvedStartPoint.address;
        }

        if (hasResolvedStart || resolvedWaypoints.length) {
          next.middlePoints = resolvedWaypoints.map((wp) => ({
            label: wp.label,
            address: wp.address,
          }));
        }

        if (resolvedGoalPoint) {
          next.goalLabel = resolvedGoalPoint.label;
          next.goalAddress = resolvedGoalPoint.address;
        }

        const bestMainAddress =
          resolvedGoalPoint?.address ||
          parsed.destinationAddressCandidate ||
          resolvedStartPoint?.address ||
          '';
        if (bestMainAddress) {
          next.address = bestMainAddress;
        }

        if (mainPref) {
          next.prefectureCode = mainPref;
          next.subPrefectureCodes = Array.from(
            new Set(
              [...current.subPrefectureCodes, ...subPrefs].filter(
                (code) => code && code !== mainPref,
              ),
            ),
          );
        }

        return next;
      });

      if (hasResolvedStart || resolvedWaypoints.length) syncMiddlePointKeys(nextMiddleKeys);

      const complete = resolvedStartPoint?.address && resolvedGoalPoint?.address &&
        resolvedWaypoints.every(point => point.address);
      if (complete) {
        urlLockedRef.current = true;
        setUrlLocked(true);
        setMapsApplyStatus('success');
        setMapsApplyMessage(
          needsAddress
            ? '各地点を反映しました。住所を補った地点があるので、投稿前にルート設定をご確認ください。'
            : 'ルート設定に各地点の名前と住所を反映しました。',
        );
      } else {
        urlLockedRef.current = false;
        setUrlLocked(false);
        setMapsApplyStatus('notice');
        setMapsApplyMessage(
          '取得できた地点情報を反映しました。ルート設定で未入力の地点名・住所を確認してください。',
        );
      }
    } finally {
      setApplyingMapsUrl(false);
    }
  }

  function handleUnlockGoogleMapsUrl() {
    isDirtyRef.current = true;
    setDraftNotice('');
    urlLockedRef.current = false;
    setUrlLocked(false);
    setForm((current) => ({
      ...current,
      googleMapsUrl: '',
    }));
    setMapsApplyStatus('notice');
    setMapsApplyMessage(
      '設定していたGoogleマップURLを解除しました。スタート・中間・ゴール地点を自由に手動編集できます。',
    );
  }

  function applyFixedPointAddress(
    field: 'startAddress' | 'goalAddress',
    address: string,
    prefectureCode: string,
  ) {
    isDirtyRef.current = true;
    setDraftNotice('');
    setForm((current) => {
      const next: RouteFormValues = { ...current, [field]: address };
      if (!current.prefectureCode && prefectureCode) {
        next.prefectureCode = prefectureCode;
        next.subPrefectureCodes = current.subPrefectureCodes.filter(
          (code) => code !== prefectureCode,
        );
      }
      return next;
    });
  }

  function applyMiddlePointAddressByKey(
    pointKey: string,
    address: string,
    prefectureCode: string,
  ) {
    isDirtyRef.current = true;
    setDraftNotice('');
    setForm((current) => {
      const targetIndex = middlePointKeysRef.current.indexOf(pointKey);
      if (targetIndex < 0 || targetIndex >= current.middlePoints.length) {
        return current;
      }

      const next: RouteFormValues = {
        ...current,
        middlePoints: current.middlePoints.map((point, idx) =>
          idx === targetIndex ? { ...point, address } : point,
        ),
      };

      if (!current.prefectureCode && prefectureCode) {
        next.prefectureCode = prefectureCode;
        next.subPrefectureCodes = current.subPrefectureCodes.filter(
          (code) => code !== prefectureCode,
        );
      }

      return next;
    });
  }

  function addMiddlePoint() {
    isDirtyRef.current = true;
    setDraftNotice('');
    const nextKey = createMiddlePointKey();
    syncMiddlePointKeys([...middlePointKeysRef.current, nextKey]);
    setForm((current) => ({
      ...current,
      middlePoints: [...current.middlePoints, { label: '', address: '' }],
    }));
  }

  function updateMiddlePoint(
    index: number,
    field: keyof MiddlePointInput,
    value: string,
  ) {
    isDirtyRef.current = true;
    setDraftNotice('');
    setForm((current) => ({
      ...current,
      middlePoints: current.middlePoints.map((point, currentIndex) =>
        currentIndex === index ? { ...point, [field]: value } : point,
      ),
    }));
  }

  function removeMiddlePoint(index: number) {
    isDirtyRef.current = true;
    setDraftNotice('');
    syncMiddlePointKeys(
      middlePointKeysRef.current.filter(
        (_key, currentIndex) => currentIndex !== index,
      ),
    );
    setForm((current) => {
      const remaining = current.middlePoints.filter(
        (_point, currentIndex) => currentIndex !== index,
      );
      return {
        ...current,
        middlePoints: remaining,
      };
    });
  }

  function handleClearForm() {
    suppressNextAutoSaveRef.current = true;
    isDirtyRef.current = false;
    lastSavedAtRef.current = 0;
    clearDraftPayload(isEditMode, id);

    const freshEmptyForm: RouteFormValues = {
      ...emptyForm,
      subPrefectureCodes: [],
      middlePoints: [],
    };
    formRef.current = freshEmptyForm;
    urlLockedRef.current = false;
    setForm(freshEmptyForm);
    setUrlLocked(false);
    syncMiddlePointKeys([]);
    setFiles([]);
    setDeletePhotoIds([]);
    setSubmitAttempted(false);
    setError('');
    setMapsApplyMessage('');
    setMapsApplyStatus(null);
    setHasSavedDraft(false);
    setDraftNotice('入力内容と下書きをクリアしました。');
  }

  useEffect(() => {
    async function loadRoute() {
      if (!isEditMode || id === undefined || !supabase || !user) {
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
            route_photos(id, storage_path, thumb_path, sort_order)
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

      if (!data) {
        setError('投稿が見つかりません。');
        setLoading(false);
        return;
      }

      if (!isOwner(data, user)) {
        setNotOwner(true);
        setLoading(false);
        return;
      }

      setExistingPhotos(data.route_photos || []);

      const existingEditDraft = readDraftPayload(true, id);
      if (existingEditDraft) {
        isDirtyRef.current = true;
        lastSavedAtRef.current = existingEditDraft.updatedAt;
        formRef.current = existingEditDraft.form;
        urlLockedRef.current = existingEditDraft.urlLocked;
        setForm(existingEditDraft.form);
        setUrlLocked(existingEditDraft.urlLocked);
        syncMiddlePointKeys(
          existingEditDraft.form.middlePoints.map(() => createMiddlePointKey()),
        );
        setHasSavedDraft(true);
        setLoading(false);
        return;
      }

      const startPoint = data.route_points?.find(
        (point) => point.point_type === 'start',
      );
      const goalPoint = data.route_points?.find(
        (point) => point.point_type === 'goal',
      );
      const middlePoints =
        data.route_points
          ?.filter((point) => point.point_type === 'middle')
          .map((point) => ({
            label: point.label || '',
            address: point.address || '',
          })) || [];

      const mainPrefStr = String(data.prefecture_code || '');

      const initialMiddlePoints = middlePoints;

      const loadedValues: RouteFormValues = {
        title: data.title || '',
        summary: data.summary || '',
        description: data.description || '',
        address: data.address || '',
        siteUrl: data.site_url || '',
        googleMapsUrl: data.google_maps_url || '',
        prefectureCode: mainPrefStr,
        subPrefectureCodes:
          data.route_prefectures
            ?.filter(
              (prefecture) =>
                !prefecture.is_main &&
                String(prefecture.prefecture_code) !== mainPrefStr,
            )
            .map((prefecture) => String(prefecture.prefecture_code)) || [],
        startLabel: startPoint?.label || '',
        startAddress: startPoint?.address || '',
        middlePoints: initialMiddlePoints,
        goalLabel: goalPoint?.label || '',
        goalAddress: goalPoint?.address || '',
      };

      const shouldLockInitial = Boolean(
        loadedValues.googleMapsUrl.trim() && loadedValues.startAddress && loadedValues.goalAddress &&
        middlePoints.every(point => point.address),
      );
      isDirtyRef.current = false;
      setSubmitAttempted(false);
      formRef.current = loadedValues;
      urlLockedRef.current = shouldLockInitial;
      setForm(loadedValues);
      setUrlLocked(shouldLockInitial);
      syncMiddlePointKeys(
        initialMiddlePoints.map(() => createMiddlePointKey()),
      );
      setLoading(false);
    }

    void loadRoute();
  }, [createMiddlePointKey, id, isEditMode, syncMiddlePointKeys, user]);

  function validate(): string {
    if (!form.title.trim() || form.title.length > 100) {
      return 'タイトルは必須（100文字以内）です。';
    }
    if (form.summary.length > 255) {
      return '概要は255文字以内にしてください。';
    }
    if (!form.prefectureCode) {
      return 'メインで通った都道府県を選択してください。';
    }
    if (!hasStartPoint || !hasGoalPoint) {
      return 'スタート地点とゴール地点を入力してください。';
    }
    if (form.address.length > 255) {
      return '住所は255文字以内にしてください。';
    }
    if (form.siteUrl && !/^https?:\/\/.+/.test(form.siteUrl)) {
      return '目的地のサイトはURL形式で入力してください。';
    }
    const normalizedMapsUrl = normalizeGoogleMapsUrlInput(form.googleMapsUrl);
    if (normalizedMapsUrl.length > 16384) {
      return 'Google Maps共有URLは16384文字以内にしてください。';
    }
    if (!isGoogleMapsUrl(normalizedMapsUrl)) {
      return 'Google Maps共有URLには、Google Mapsの共有画面でコピーしたHTTPS URLを入力してください。';
    }
    if (remainingPhotoCount > 10) {
      return '写真は最大10枚までです。';
    }
    return '';
  }

  async function savePrefectures(
    client: NonNullable<typeof supabase>,
    routeId: number,
  ) {
    if (isEditMode) {
      await client.from('route_prefectures').delete().eq('route_id', routeId);
    }

    const uniqueSubCodes = Array.from(
      new Set(
        form.subPrefectureCodes.filter(
          (code) => code && code !== form.prefectureCode,
        ),
      ),
    );

    const rows: TablesInsert<'route_prefectures'>[] = [
      {
        route_id: routeId,
        prefecture_code: Number(form.prefectureCode),
        is_main: true,
      },
      ...uniqueSubCodes.map((code) => ({
        route_id: routeId,
        prefecture_code: Number(code),
        is_main: false,
      })),
    ];

    if (rows.length) {
      const { error: insertError } = await client
        .from('route_prefectures')
        .insert(rows);
      if (insertError) throw insertError;
    }
  }

  async function savePoints(
    client: NonNullable<typeof supabase>,
    routeId: number,
  ) {
    if (isEditMode) {
      await client.from('route_points').delete().eq('route_id', routeId);
    }

    const rows = buildPointRows(routeId, form);
    if (rows.length) {
      const { error: insertError } = await client
        .from('route_points')
        .insert(rows);
      if (insertError) throw insertError;
    }
  }

  async function deleteSelectedPhotos(
    client: NonNullable<typeof supabase>,
    routeId: number,
  ) {
    if (!deletePhotoIds.length) return;

    const targets = existingPhotos.filter((photo) =>
      deletePhotoIds.includes(photo.id),
    );
    const paths = targets
      .flatMap((photo) => [photo.storage_path, photo.thumb_path])
      .filter((path): path is string => Boolean(path));

    if (paths.length) {
      await client.storage.from(storageBucket).remove(paths);
    }

    const { error: deleteError } = await client
      .from('route_photos')
      .delete()
      .eq('route_id', routeId)
      .in('id', deletePhotoIds);

    if (deleteError) throw deleteError;
  }

  async function uploadPhotos(
    client: NonNullable<typeof supabase>,
    userId: string,
    routeId: number,
  ) {
    if (!files.length) return;

    const rows: TablesInsert<'route_photos'>[] = [];
    for (const [index, file] of files.entries()) {
      const storagePath = `${userId}/${routeId}/${safeStorageName(file)}`;
      const { error: uploadError } = await client.storage
        .from(storageBucket)
        .upload(storagePath, file);

      if (uploadError) throw uploadError;

      rows.push({
        route_id: routeId,
        storage_path: storagePath,
        thumb_path: null,
        sort_order: existingPhotos.length + index,
      });
    }

    const { error: insertError } = await client
      .from('route_photos')
      .insert(rows);
    if (insertError) throw insertError;
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (applyingMapsUrl || submitting) return;
    setError('');
    setSubmitAttempted(true);

    if (!supabase || !user) {
      setError('Supabase環境変数が未設定です。');
      return;
    }

    const client = supabase;

    const validationError = validate();
    if (validationError) {
      setError(validationError);
      return;
    }

    setSubmitting(true);

    try {
      let routeId = id;
      const normalizedMapsUrl = normalizeGoogleMapsUrlInput(form.googleMapsUrl);
      const routePayload: TablesInsert<'routes'> = {
        user_id: user.id,
        title: form.title.trim(),
        summary: form.summary.trim() || null,
        description: form.description.trim() || null,
        address: form.address.trim() || form.goalAddress.trim() || null,
        site_url: form.siteUrl.trim() || null,
        google_maps_url: normalizedMapsUrl || null,
        prefecture_code: Number(form.prefectureCode),
      };

      if (isEditMode) {
        if (routeId === undefined) throw new Error('投稿IDが不明です。');
        const { error: updateError } = await client
          .from('routes')
          .update(routePayload)
          .eq('id', routeId);
        if (updateError) throw updateError;
      } else {
        const { data, error: insertError } = await client
          .from('routes')
          .insert(routePayload)
          .select('id')
          .single();
        if (insertError) throw insertError;
        if (!data || !Number.isFinite(data.id)) {
          throw new Error('作成した投稿IDの取得に失敗しました。');
        }
        routeId = data.id;
      }

      await savePrefectures(client, routeId);
      await savePoints(client, routeId);
      await deleteSelectedPhotos(client, routeId);
      await uploadPhotos(client, user.id, routeId);

      // 登録・更新成功時のみ下書きを削除してリセット
      suppressNextAutoSaveRef.current = true;
      isDirtyRef.current = false;
      lastSavedAtRef.current = 0;
      clearDraftPayload(isEditMode, id);
      setHasSavedDraft(false);

      try {
        window.sessionStorage.setItem(
          'dm_route_saved_notice',
          normalizedMapsUrl
            ? 'ルートURLを反映し、スタート地点・ゴール地点に設定した内容で保存・投稿しました。'
            : '投稿を保存しました。',
        );
      } catch {
        // ストレージ制限時は無視
      }

      navigate(`/routes/${routeId}`);
    } catch (submitError) {
      setError(getErrorMessage(submitError, '保存に失敗しました。'));
    } finally {
      setSubmitting(false);
    }
  }

  if (loading) {
    return (
      <div className="route-form-page">
        <section className="panel">投稿を読み込んでいます...</section>
      </div>
    );
  }
  if (notOwner) {
    return (
      <div className="route-form-page">
        <section className="panel">
          <h1>権限がありません</h1>
          <p>この投稿を編集できるのは投稿者本人だけです。</p>
        </section>
      </div>
    );
  }

  return (
    <AuthGuard>
      <div className="route-form-page">
        <section className="form-panel wide">
          <div className="heading-with-help page-title-with-help">
            <h1>{pageTitle}</h1>
            <HelpTip
              title={pageTitle}
              description={
                isEditMode
                  ? '投稿済みのドライブコースの内容・都道府県・ルート地点・写真を更新する画面です。'
                  : 'おすすめのドライブコースやツーリングルートを新しく投稿して共有する画面です。入力内容は自動で下書き保存されます。'
              }
              usage="一番上のGoogleマップURL欄からルート情報を自動反映するか、タイトル・メイン都道府県・ルート地点を入力して「投稿する／更新する」を押してください。"
            />
          </div>

          {(hasSavedDraft || draftNotice) && (
            <div className="draft-status-banner" role="status">
              <span className="draft-status-text">
                {draftNotice
                  ? draftNotice
                  : '入力内容を自動保存しています（別アプリやタブへ移動しても保持されます）'}
              </span>
              {hasSavedDraft && (
                <button
                  type="button"
                  className="draft-clear-btn"
                  onClick={handleClearForm}
                  disabled={applyingMapsUrl || submitting}
                >
                  入力内容をクリア
                </button>
              )}
            </div>
          )}

          {error && <p className="error">{error}</p>}

          <form onSubmit={handleSubmit}>
            <div className="gmaps-url-top-section">
              <div className="form-field-label-row">
                <label htmlFor="route-gmaps-url">
                  🗺️ GoogleマップのルートURL（任意）
                </label>
                <HelpTip
                  title="GoogleマップのルートURL（任意）"
                  description="Googleマップの共有リンクや通常のルートURLから、各地点の名前と住所を取り込みます。住所が見つからない場合はルート設定で補えます。"
                  usage="Googleマップで出発地と目的地を設定して「共有」→「リンクをコピー」でURLを取得し、ここに貼り付けて「使用する（ルート情報を反映）」ボタンを押してください。手動で修正したい場合は、下の「設定しているURLを解除」ボタンからいつでも解除できます。"
                />
              </div>
              <div className="gmaps-url-input-row">
                <input
                  id="route-gmaps-url"
                  type="text"
                  inputMode="url"
                  disabled={applyingMapsUrl || submitting}
                  value={form.googleMapsUrl}
                  onChange={(event) => {
                    const nextVal = event.target.value;
                    setMapsApplyMessage('');
                    setMapsApplyStatus(null);
                    if (urlLocked) {
                      urlLockedRef.current = false;
                      setUrlLocked(false);
                    }
                    updateField('googleMapsUrl', nextVal);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault();
                      void handleUseGoogleMapsUrl();
                    }
                  }}
                  placeholder="https://www.google.com/maps/dir/... または https://maps.app.goo.gl/..."
                />
                <button
                  type="button"
                  className="gmaps-use-btn"
                  onClick={() => void handleUseGoogleMapsUrl()}
                  disabled={applyingMapsUrl || submitting}
                >
                  {applyingMapsUrl
                    ? '解析・反映中...'
                    : '使用する（ルート情報を反映）'}
                </button>
              </div>
              <small className="gmaps-url-helper">
                「使用する」を押すと、出発地・経由地・目的地を順番に入力します。URLに住所がない場合は
                <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">© OpenStreetMap contributors</a>
                のデータで補います。取得できない項目は手動で入力できます。
              </small>

              {mapsApplyMessage && mapsApplyStatus && (
                <p
                  className={`gmaps-feedback-box is-${mapsApplyStatus}`}
                  role={mapsApplyStatus === 'warning' ? 'alert' : 'status'}
                >
                  {mapsApplyMessage}
                </p>
              )}

              {form.googleMapsUrl.trim() &&
                !mapsApplyStatus &&
                (!parsedGoogleMaps.isValidGoogleMapsUrl ||
                  (!parsedGoogleMaps.isShortenedUrl &&
                    parsedGoogleMaps.hasParsedRoute)) && (
                  <div className="gmaps-parse-preview">
                    {!parsedGoogleMaps.isValidGoogleMapsUrl ? (
                      <p className="gmaps-parse-warning">
                        有効なGoogleマップのHTTPS URLを入力してください（google.co.jp/maps、maps.app.goo.gl、goo.gl/maps）。
                      </p>
                    ) : (
                      <div className="gmaps-parse-result">
                        <div className="gmaps-parse-title">
                          URLから検出されたルート情報
                        </div>
                        <div className="gmaps-parse-points">
                          <div className="gmaps-parse-point">
                            <span className="gmaps-parse-badge is-start">
                              🚩 出発地
                            </span>
                            <span>
                              {parsedGoogleMaps.start || '未指定'}
                              {parsedGoogleMaps.startPoint?.address &&
                              parsedGoogleMaps.startPoint.address !==
                                parsedGoogleMaps.start
                                ? `（${parsedGoogleMaps.startPoint.address}）`
                                : ''}
                            </span>
                          </div>
                          {parsedGoogleMaps.waypointPoints.length > 0 && (
                            <div className="gmaps-parse-point">
                              <span className="gmaps-parse-badge is-middle">
                                📍 経由地
                              </span>
                              <span>
                                {parsedGoogleMaps.waypointPoints
                                  .map((wp) =>
                                    wp.address && wp.address !== wp.label
                                      ? `${wp.label}（${wp.address}）`
                                      : wp.label,
                                  )
                                  .join(' → ')}
                              </span>
                            </div>
                          )}
                          <div className="gmaps-parse-point">
                            <span className="gmaps-parse-badge is-goal">
                              🏁 到着地
                            </span>
                            <span>
                              {parsedGoogleMaps.goal || '未指定'}
                              {parsedGoogleMaps.goalPoint?.address &&
                              parsedGoogleMaps.goalPoint.address !==
                                parsedGoogleMaps.goal
                                ? `（${parsedGoogleMaps.goalPoint.address}）`
                                : ''}
                            </span>
                          </div>
                        </div>
                        <p className="gmaps-parse-hint">
                          「使用する」を押すと、下の入力欄に反映されます。
                        </p>
                      </div>
                    )}
                  </div>
                )}
            </div>

            <div className="form-field">
              <div className="form-field-label-row">
                <label htmlFor="route-title">タイトル（必須）</label>
                <HelpTip
                  title="タイトル（必須）"
                  description="投稿一覧や日本地図の人気カードに表示されるドライブコースの名前です（100文字以内）。"
                  usage="「海沿いサンセットロード」のように、走る場所や魅力が伝わるタイトルを入力してください。"
                />
              </div>
              <input
                id="route-title"
                type="text"
                maxLength={100}
                value={form.title}
                onChange={(event) => updateField('title', event.target.value)}
                required
              />
            </div>

            <div className="form-field">
              <div className="form-field-label-row">
                <label htmlFor="route-summary">概要（任意）</label>
                <HelpTip
                  title="概要（任意）"
                  description="一覧カードに短く表示されるキャッチコピー・一言まとめです（255文字以内）。"
                  usage="「海沿いを走る約40kmの爽快コース」など、コースの特徴を1〜2行で入力できます。"
                />
              </div>
              <input
                id="route-summary"
                type="text"
                maxLength={255}
                value={form.summary}
                onChange={(event) => updateField('summary', event.target.value)}
              />
            </div>

            <div className="form-field">
              <div className="form-field-label-row">
                <label htmlFor="route-description">説明（任意）</label>
                <HelpTip
                  title="説明（任意）"
                  description="投稿詳細ページに表示されるコースの見どころやアドバイスを自由に書ける欄です。"
                  usage="おすすめの時間帯、駐車場・道の駅の情報、景観のポイントなどを詳しく書くと他のドライバーの参考になります。"
                />
              </div>
              <textarea
                id="route-description"
                value={form.description}
                onChange={(event) =>
                  updateField('description', event.target.value)
                }
              />
            </div>

            <div className="form-field">
              <div className="form-field-label-row">
                <label htmlFor="route-main-prefecture">メイン都道府県（必須）</label>
                <HelpTip
                  title="メイン都道府県（必須）"
                  description="このドライブコースの中心となる都道府県を1つ指定します。"
                  usage="プルダウンから選択してください。上の「URLを使用」ボタンから自動判定された都道府県もここから確認・変更できます。"
                />
              </div>
              <PrefectureSelect
                id="route-main-prefecture"
                value={form.prefectureCode}
                onChange={handleMainPrefectureChange}
                required
              />
              <small>ドライブコースの中心となる都道府県を1つ選択してください。</small>
            </div>

            <div
              className={`sub-pref-picker ${!hasMainPrefecture ? 'is-disabled' : ''}`}
              aria-disabled={!hasMainPrefecture}
            >
              <div className="sub-pref-header">
                <span className="sub-pref-label heading-with-help">
                  <span>サブ都道府県（任意・複数選択可）</span>
                  <HelpTip
                    title="サブ都道府県（任意・複数選択可）"
                    description="県境をまたぐルートで、メイン以外に経由・関連する都道府県を追加登録できる項目です。"
                    usage="メイン都道府県を選ぶと、経由する都道府県も登録できます。サブ都道府県は投稿一覧の検索対象ですが、トップページの地図の投稿件数には含まれません。"
                  />
                </span>
                <div className="sub-pref-actions">
                  <span className="sub-pref-count">
                    選択中: {form.subPrefectureCodes.length}件
                  </span>
                  {hasMainPrefecture && form.subPrefectureCodes.length > 0 && (
                    <button
                      type="button"
                      className="sub-pref-clear-btn"
                      onClick={() => updateField('subPrefectureCodes', [])}
                    >
                      選択をクリア
                    </button>
                  )}
                </div>
              </div>
              <p className="sub-pref-help">
                県境をまたぐルートの場合、メイン以外に経由・関連する都道府県を複数選択できます（選択した都道府県の一覧検索にも表示されます）。
              </p>
              {!hasMainPrefecture && (
                <p className="sub-pref-locked-notice" role="status">
                  ※先にメイン都道府県を選択してください
                </p>
              )}
              <fieldset
                className="sub-pref-fieldset"
                disabled={!hasMainPrefecture}
              >
                <div
                  className={`sub-pref-grid ${!hasMainPrefecture ? 'is-disabled' : ''}`}
                  role="group"
                  aria-label="サブ都道府県（複数選択）"
                >
                  {prefectures.map((prefecture) => {
                    const codeStr = String(prefecture.code);
                    const isMain = form.prefectureCode === codeStr;
                    const isSelected = form.subPrefectureCodes.includes(codeStr);
                    const isOptionDisabled = !hasMainPrefecture || isMain;
                    return (
                      <label
                        key={prefecture.code}
                        className={`sub-pref-option ${isSelected ? 'is-selected' : ''} ${
                          isMain ? 'is-main' : ''
                        } ${!hasMainPrefecture ? 'is-locked' : ''}`}
                      >
                        <input
                          type="checkbox"
                          checked={isSelected}
                          disabled={isOptionDisabled}
                          onChange={() => toggleSubPrefecture(codeStr)}
                        />
                        <span>{prefecture.name}</span>
                        {isMain && <em className="sub-pref-main-tag">メイン</em>}
                      </label>
                    );
                  })}
                </div>
              </fieldset>
              {hasMainPrefecture && form.subPrefectureCodes.length > 0 && (
                <p className="sub-pref-selected-names">
                  選択済み：
                  {form.subPrefectureCodes
                    .map((code) => getPrefectureName(code))
                    .join('・')}
                </p>
              )}
            </div>

            <div className="form-field">
              <div className="form-field-label-row">
                <label htmlFor="route-address">メイン住所・エリア（任意）</label>
                <HelpTip
                  title="メイン住所・エリア（任意）"
                  description="投稿詳細ページの「情報」欄に表示される代表住所・エリア名です。"
                  usage="上の「URLを使用（ルート情報を反映）」ボタンを押すとGoogleマップURLから自動入力されます。そのまま手動で修正することもできます。"
                />
              </div>
              <input
                id="route-address"
                type="text"
                maxLength={255}
                value={form.address}
                onChange={(event) => updateField('address', event.target.value)}
                placeholder="例: 神奈川県藤沢市江の島２丁目"
              />
            </div>

            <div className="form-field">
              <div className="form-field-label-row">
                <label htmlFor="route-site-url">目的地のサイト（任意）</label>
                <HelpTip
                  title="目的地のサイト（任意）"
                  description="立ち寄り先や観光スポット・道の駅などの公式WebサイトURLを登録できる欄です。"
                  usage="https:// から始まるURLを入力すると、投稿詳細画面からリンクで開けるようになります。"
                />
              </div>
              <input
                id="route-site-url"
                type="url"
                value={form.siteUrl}
                onChange={(event) => updateField('siteUrl', event.target.value)}
                placeholder="https://example.com"
              />
            </div>

            <hr />

            <div className="heading-with-help section-heading-with-help">
              <h2>ルート設定</h2>
              <HelpTip
                title="ルート設定"
                description="ドライブのスタート地点・中間地点（経由スポット）・ゴール地点を登録するエリアです。GoogleマップURLを反映している間は、URL情報とのズレを防ぐため各地点の入力欄がロックされます。"
                usage="URL連動を解除して各地点を手動で入力・修正したい場合は、このエリア上部の「設定しているURLを解除」ボタンを押してください。スタート地点とゴール地点は必須項目です。"
              />
            </div>

            {urlLocked ? (
              <div className="route-url-lock-panel">
                <div className="route-url-lock-header">
                  <span className="route-url-lock-badge">
                    🔗 GoogleマップURL連動中
                  </span>
                  <button
                    type="button"
                    className="gmaps-unlock-btn"
                    disabled={applyingMapsUrl}
                    onClick={handleUnlockGoogleMapsUrl}
                  >
                    設定しているURLを解除
                  </button>
                </div>
                <p className="route-url-locked-notice" role="status">
                  🔒 現在、GoogleマップURLから自動取得したルートが反映されているため手動編集できません。地点を手動で入力・変更したい場合は、上の「設定しているURLを解除」ボタンを押してください。
                </p>
              </div>
            ) : (
              <p className="route-settings-note">
                地点名と住所を入力してください。Googleマップから取り込んだ内容もここで確認できます。
              </p>
            )}

            <div className={`route-mode-panel ${urlLocked ? 'is-url-locked' : ''}`}>
              <div
                className={`point-box ${urlLocked ? 'is-locked' : ''} ${
                  submitAttempted && !hasStartPoint ? 'is-missing' : ''
                }`}
              >
                <div className="heading-with-help point-heading-with-help">
                  <h3>🚩 スタート地点（必須）</h3>
                  <HelpTip
                    title="スタート地点（必須）"
                    description="ドライブコースの出発地点名と住所を設定する必須項目です（地点名または住所のどちらか一方以上が必要です）。"
                    usage="GoogleマップURLを「使用する」と自動で名称・住所が入力されロックされます。手動で入力・編集したい場合は「設定しているURLを解除」を押してから入力するか、「📍 現在地を取得」「📮 郵便番号から住所を取得」をご利用ください。"
                  />
                </div>
                <input
                  type="text"
                  value={form.startLabel}
                  disabled={urlLocked || applyingMapsUrl}
                  onChange={(event) => updateField('startLabel', event.target.value)}
                  placeholder="地点名（例: 東京駅丸の内口）"
                />
                <input
                  type="text"
                  value={form.startAddress}
                  disabled={urlLocked || applyingMapsUrl}
                  onChange={(event) =>
                    updateField('startAddress', event.target.value)
                  }
                  placeholder="住所（地点名のみ入力時は任意）"
                />
                <PointAddressAutofill
                  pointLabel="スタート地点"
                  disabled={urlLocked || applyingMapsUrl}
                  onApplyAddress={(address, prefCode) =>
                    applyFixedPointAddress('startAddress', address, prefCode)
                  }
                />
                {submitAttempted && !hasStartPoint && (
                  <p className="point-field-error" role="alert">
                    スタート地点（地点名または住所）を入力してください。
                  </p>
                )}
              </div>

              <div className="manual-middle-section">
                <div className="heading-with-help point-heading-with-help">
                  <h3>📍 中間地点（経由スポット・任意）</h3>
                  <HelpTip
                    title="中間地点（経由スポット・任意）"
                    description="途中で立ち寄った道の駅・展望台・景勝地・カフェなどの経由スポットを任意で登録できる欄です。経由地がないルートの場合は追加しなくても投稿できます。"
                    usage="経由スポットを追加したい場合は、下の「＋ 中間地点を追加」ボタンを押して地点名や住所を入力してください（GoogleマップURLに経由地が含まれている場合は自動で反映・ロックされます）。"
                  />
                </div>
                {form.middlePoints.map((point, index) => {
                  const pointKey =
                    middlePointKeys[index] || `middle-fallback-${index}`;
                  return (
                    <div
                      className={`point-box ${urlLocked ? 'is-locked' : ''}`}
                      key={pointKey}
                    >
                      <input
                        type="text"
                        value={point.label}
                        disabled={urlLocked || applyingMapsUrl}
                        onChange={(event) =>
                          updateMiddlePoint(index, 'label', event.target.value)
                        }
                        placeholder="中間地点名（例: 道の駅・展望台）"
                      />
                      <input
                        type="text"
                        value={point.address}
                        disabled={urlLocked || applyingMapsUrl}
                        onChange={(event) =>
                          updateMiddlePoint(index, 'address', event.target.value)
                        }
                        placeholder="住所（任意）"
                      />
                      <PointAddressAutofill
                        pointLabel={`中間地点${index + 1}`}
                        disabled={urlLocked || applyingMapsUrl}
                        onApplyAddress={(address, prefCode) =>
                          applyMiddlePointAddressByKey(pointKey, address, prefCode)
                        }
                      />
                      <button
                        type="button"
                        className="danger-button"
                        disabled={urlLocked || applyingMapsUrl}
                        onClick={() => removeMiddlePoint(index)}
                      >
                        削除
                      </button>
                    </div>
                  );
                })}
                <button
                  type="button"
                  className="add-middle-btn"
                  disabled={urlLocked || applyingMapsUrl}
                  onClick={addMiddlePoint}
                >
                  ＋ 中間地点を追加
                </button>
              </div>

              <div
                className={`point-box ${urlLocked ? 'is-locked' : ''} ${
                  submitAttempted && !hasGoalPoint ? 'is-missing' : ''
                }`}
              >
                <div className="heading-with-help point-heading-with-help">
                  <h3>🏁 ゴール地点（必須）</h3>
                  <HelpTip
                    title="ゴール地点（必須）"
                    description="ドライブコースの到着地点名と住所を設定する必須項目です（地点名または住所のどちらか一方以上が必要です）。"
                    usage="GoogleマップURLを「使用する」と自動で名称・住所が入力されロックされます。手動で入力・編集したい場合は「設定しているURLを解除」を押してから入力するか、「📍 現在地を取得」「📮 郵便番号から住所を取得」をご利用ください。"
                  />
                </div>
                <input
                  type="text"
                  value={form.goalLabel}
                  disabled={urlLocked || applyingMapsUrl}
                  onChange={(event) => updateField('goalLabel', event.target.value)}
                  placeholder="地点名（例: 〇〇展望灯台）"
                />
                <input
                  type="text"
                  value={form.goalAddress}
                  disabled={urlLocked || applyingMapsUrl}
                  onChange={(event) =>
                    updateField('goalAddress', event.target.value)
                  }
                  placeholder="住所（地点名のみ入力時は任意）"
                />
                <PointAddressAutofill
                  pointLabel="ゴール地点"
                  disabled={urlLocked || applyingMapsUrl}
                  onApplyAddress={(address, prefCode) =>
                    applyFixedPointAddress('goalAddress', address, prefCode)
                  }
                />
                {submitAttempted && !hasGoalPoint && (
                  <p className="point-field-error" role="alert">
                    ゴール地点（地点名または住所）を入力してください。
                  </p>
                )}
              </div>
            </div>

            <hr />

            <div className="heading-with-help section-heading-with-help">
              <h2>写真</h2>
              <HelpTip
                title="写真（最大10枚）"
                description="ドライブ中に撮影した風景や愛車の写真（JPG・PNG・WebP形式）を最大10枚までアップロードできます。1枚目の写真が投稿一覧や日本地図カードのサムネイル（代表写真）になります。"
                usage="複数枚をまとめて選ぶことも、追加で選び足すことも可能です（合計10枚まで）。削除したい写真はプレビュー右上の「×」ボタンで取り消せます。"
              />
            </div>
            <p className="photo-section-note">
              ※1枚目の写真が投稿一覧や地図カードのサムネイルになります（JPG・PNG・WebP形式／最大10枚まで）。
            </p>
            {(visibleExistingPhotos.length > 0 || filePreviews.length > 0) && (
              <div className="existing-photos">
                {visibleExistingPhotos.map((photo) => (
                  <div key={photo.id} className="photo-delete-card">
                    <button
                      type="button"
                      className="photo-delete-button"
                      onClick={() =>
                        setDeletePhotoIds([...deletePhotoIds, photo.id])
                      }
                      aria-label="登録済み写真を削除"
                    >
                      ×
                    </button>
                    <img
                      src={getPublicPhotoUrl(
                        photo.thumb_path || photo.storage_path,
                      )}
                      alt=""
                      loading="lazy"
                    />
                  </div>
                ))}

                {filePreviews.map((preview, index) => (
                  <div key={preview.key} className="photo-delete-card is-new">
                    <button
                      type="button"
                      className="photo-delete-button"
                      onClick={() => handleRemoveNewFile(index)}
                      aria-label={`${preview.name} を削除`}
                    >
                      ×
                    </button>
                    <img src={preview.url} alt={preview.name} />
                  </div>
                ))}
              </div>
            )}

            <div className="form-field">
              <div className="form-field-label-row">
                <label htmlFor="route-photos">写真を追加（最大10枚）</label>
              </div>
              <input
                id="route-photos"
                type="file"
                accept="image/jpeg,image/png,image/webp"
                multiple
                onChange={(event) => {
                  const picked = Array.from(event.target.files || []);
                  if (picked.length > 0) {
                    setFiles((current) => [...current, ...picked]);
                  }
                  event.target.value = '';
                }}
              />
              <small>現在の保存予定: {remainingPhotoCount} / 10枚</small>
            </div>

            {error && (
              <p className="error form-submit-error" role="alert">
                {error}
              </p>
            )}

            <div className="form-submit-row">
              <button type="submit" disabled={submitting || applyingMapsUrl}>
                {submitting ? '保存中...' : isEditMode ? '更新する' : '投稿する'}
              </button>
              <button
                type="button"
                className="clear-form-btn"
                onClick={handleClearForm}
                disabled={submitting || applyingMapsUrl}
              >
                入力内容をクリア
              </button>
            </div>
          </form>
        </section>
      </div>
    </AuthGuard>
  );
}
