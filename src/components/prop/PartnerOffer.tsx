import clsx from 'clsx';
import { Check, Copy, ExternalLink } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { reportImpression, usePropPartner } from '../../hooks/usePropPartner';
import { mediaSrc } from '../../services/api';
import { backend } from '../../services';
import { PARTNER_LABEL, destinationUrl, newClickId, type PropPlacement } from '../../services/propTracking';

/**
 * The partner prop firm's offer (set in the admin panel: «شبیه‌ساز پراپ ← پراپ همکار»), at one of its
 * places. Nothing shows when there is no partner, the place is turned off, or the offer is not for this
 * user. Seeing it and clicking it are counted for the admin's statistics; the click's id goes along
 * to the partner's site, which can report a purchase with it.
 */
export function PartnerOffer({ placement, variant = 'banner', className }: { placement: PropPlacement; variant?: 'banner' | 'card'; className?: string }) {
  const partner = usePropPartner();
  const link = partner?.links[placement];
  const shown = !!partner && !!link && partner.placements[placement];
  const [clickId, setClickId] = useState(newClickId);
  const [copied, setCopied] = useState(false);
  const href = useMemo(() => (partner && link ? destinationUrl(partner, link, clickId) : ''), [partner, link, clickId]);

  useEffect(() => {
    if (shown && href) reportImpression(placement);
  }, [shown, href, placement]);

  if (!shown || !href || !partner) return null;

  const onClick = () => {
    void backend.propClick({ id: clickId, placement }).catch(() => undefined);
    // a new id for a later click
    setTimeout(() => setClickId(newClickId()), 0);
  };
  const copy = () => {
    void navigator.clipboard?.writeText(partner.code).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  };
  const logo = partner.logoUrl ? (
    <img src={mediaSrc(partner.logoUrl)} alt="" className="h-12 w-12 shrink-0 rounded-xl object-contain" />
  ) : (
    <span className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-raised text-base font-extrabold text-accent-ink" aria-hidden="true">
      {partner.name.slice(0, 1) || '★'}
    </span>
  );

  return (
    <section
      aria-label={`${PARTNER_LABEL[partner.label]}: ${partner.name}`}
      className={clsx(
        'rounded-2xl border border-accent/30 bg-gradient-to-b from-accent/10 to-surface p-4',
        variant === 'banner' ? 'flex flex-wrap items-center gap-4 sm:p-5' : 'flex flex-col gap-3',
        className,
      )}
    >
      <div className="flex min-w-0 flex-1 items-center gap-3" style={{ flexBasis: 280 }}>
        {logo}
        <div className="min-w-0">
          <span className="mb-1 inline-block rounded-md border border-line px-1.5 text-[11px] font-semibold text-muted">{PARTNER_LABEL[partner.label]}</span>
          <p className="truncate text-[15px] font-bold">{partner.name}</p>
          <p className="mt-0.5 text-[13px] leading-6 text-muted">{partner.text}</p>
        </div>
      </div>
      <div className={clsx('flex flex-wrap items-center gap-2', variant === 'card' && 'w-full')}>
        {partner.code && (
          <button
            type="button"
            onClick={copy}
            className="num inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-dashed border-accent/60 px-3 text-sm font-bold text-accent-ink"
            title="کپی کد تخفیف"
            dir="ltr"
          >
            {copied ? <Check size={15} /> : <Copy size={15} />}
            {partner.code}
          </button>
        )}
        <a href={href} target="_blank" rel="noopener" onClick={onClick} className={clsx('btn-primary min-h-[44px]', variant === 'card' && 'flex-1')}>
          مشاهده‌ی پیشنهاد <ExternalLink size={15} />
        </a>
      </div>
    </section>
  );
}
