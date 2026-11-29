import React, { useEffect, useRef, useState } from 'react';
import { CROPS, type CropKey, type FarmerInfo } from '../data/farmer';
import { useT } from '../i18n';

interface Props {
  eventId: string | null;
  farmer: FarmerInfo | null;
  /** Farmer cards a signed-in user saved before, by event. */
  saved: Record<string, FarmerInfo>;
  /** null when the user unticks 我是農民. */
  onFarmer: (info: FarmerInfo | null, eventId: string) => void;
}

/** 我是農民 (optional): the farmer's crop and land parcel number, used by the relief estimate and kept for a signed-in user. */
export function FarmerCard({ eventId, farmer, saved, onFarmer }: Props) {
  const t = useT();
  const [isFarmer, setIsFarmer] = useState(!!farmer);
  const [cadastral, setCadastral] = useState(farmer?.cadastral ?? '');
  const [crop, setCrop] = useState<CropKey | ''>(farmer?.crop ?? '');
  const [cropOther, setCropOther] = useState(farmer?.cropOther ?? '');
  const [showErrors, setShowErrors] = useState(false);
  const cropRef = useRef<HTMLSelectElement>(null);
  const otherRef = useRef<HTMLInputElement>(null);

  // What a signed-in farmer saved for this event comes back, unless they already started typing.
  useEffect(() => {
    const prev = eventId ? saved[eventId] : undefined;
    if (!prev || isFarmer) return;
    setIsFarmer(true);
    setCadastral(prev.cadastral);
    setCrop(prev.crop);
    setCropOther(prev.cropOther);
  }, [eventId, saved]);

  const cropMissing = isFarmer && !crop;
  const otherMissing = isFarmer && crop === 'other' && !cropOther.trim();

  const apply = () => {
    if (!eventId) return;
    if (cropMissing || otherMissing) {
      setShowErrors(true);
      (cropMissing ? cropRef : otherRef).current?.focus();
      return;
    }
    onFarmer({ cadastral: cadastral.trim(), crop: crop as CropKey, cropOther: cropOther.trim() }, eventId);
  };

  return (
    // noValidate: our own message explains the missing crop, instead of the browser's bubble
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        apply();
      }}
    >
        <fieldset className={`farmer-card in-panel${isFarmer ? ' open' : ''}`}>
          <legend className="sr-only">{t('我是農民', 'I am a farmer')}</legend>
          <label className="farmer-toggle">
            <input
              type="checkbox"
              checked={isFarmer}
              onChange={(e) => {
                setIsFarmer(e.target.checked);
                setShowErrors(false);
                if (!e.target.checked && eventId) onFarmer(null, eventId);
              }}
            />
            <span className="h3">{t('我是農民', 'I am a farmer')}</span>
            <span className="opt">{t('選填', 'Optional')}</span>
          </label>
          {isFarmer && (
            <div className="farmer-fields">
              <label className="farmer-field">
                <span className="lbl">
                  {t('土地地籍', 'Land parcel no.')} <span className="opt">{t('選填', 'Optional')}</span>
                </span>
                <input value={cadastral} onChange={(e) => setCadastral(e.target.value)} placeholder={t('例：台西鄉 海口段 0123 地號', 'e.g. Taixi, Haikou section, lot 0123')} autoComplete="off" />
              </label>
              <div className="farmer-field">
                <label htmlFor="farmer-crop" className="lbl">
                  {t('這塊田種的作物', 'Crop on this field')} <span className="req">{t('必填', 'Required')}</span>
                </label>
                <select
                  id="farmer-crop"
                  ref={cropRef}
                  value={crop}
                  required
                  aria-invalid={showErrors && cropMissing}
                  aria-describedby={showErrors && cropMissing ? 'crop-error' : undefined}
                  onChange={(e) => setCrop(e.target.value as CropKey)}
                >
                  <option value="" disabled>
                    {t('請選擇作物', 'Choose a crop')}
                  </option>
                  {CROPS.map((c) => (
                    <option key={c.key} value={c.key}>
                      {t(c.label)}
                    </option>
                  ))}
                </select>
                {crop === 'other' && (
                  <input
                    ref={otherRef}
                    value={cropOther}
                    onChange={(e) => setCropOther(e.target.value)}
                    placeholder={t('請填寫作物名稱', 'Name of the crop')}
                    aria-label={t('其他作物名稱', 'Other crop name')}
                    aria-invalid={showErrors && otherMissing}
                    aria-describedby={showErrors && otherMissing ? 'crop-error' : undefined}
                    required
                  />
                )}
                {showErrors && (cropMissing || otherMissing) && (
                  <span id="crop-error" className="error" role="alert">
                    {cropMissing ? t('請選擇作物，才能繼續。', 'Choose a crop to continue.') : t('請填寫作物名稱。', 'Enter the crop name.')}
                  </span>
                )}
              </div>
              <button type="submit" className="btn btn-primary">
                {t('套用', 'Apply')}
              </button>
            </div>
          )}
        </fieldset>
    </form>
  );
}
