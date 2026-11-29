"use client";
import { useState } from 'react';
import { useLanguage } from '../LanguageProvider';

const clips = [
  { key: 'combat', ru: 'Комбат', en: 'Combat' },
  { key: 'balance', ru: 'Баланс', en: 'Balanced' },
  { key: 'quality', ru: 'Качество', en: 'Quality' },
  { key: 'potato', ru: 'Potato', en: 'Potato' },
] as const;

/** All clips are local packaged media; there are no remote embeds or trackers. */
export default function LocalPreviewGallery() {
  const { language } = useLanguage();
  const [missing, setMissing] = useState<string[]>([]);
  const t = (ru: string, en: string) => language === 'en' ? en : ru;
  return <section className="desktop-panel desktop-section local-preview-gallery">
    <p className="desktop-kicker">LOCAL MEDIA / PREVIEW</p>
    <h3>{t('Сравнение профилей', 'Profile comparison')}</h3>
    <p className="desktop-muted">{t('Видео читаются из локального пакета; интернет не используется.', 'Videos are loaded from the local package; no internet is used.')}</p>
    <div className="preview-grid">
      {clips.map(clip => <article className="preview-tile" key={clip.key}>
        <h4>{language === 'en' ? clip.en : clip.ru}</h4>
        {missing.includes(clip.key) ? <div className="preview-missing">{t(`Добавьте assets/previews/${clip.key}.mp4`, `Add assets/previews/${clip.key}.mp4`)}</div> :
          <video controls preload="none" playsInline onError={() => setMissing(current => current.includes(clip.key) ? current : [...current, clip.key])}>
            <source src={`/assets/previews/${clip.key}.mp4`} type="video/mp4" />
          </video>}
      </article>)}
    </div>
  </section>;
}
