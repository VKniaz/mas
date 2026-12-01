import { LitElement, html, nothing } from 'lit';
import { styles } from './mas-delete-impact.css.js';
import { COLLECTION_MODEL_PATH, ROOT_PATH } from '../constants.js';
import { classifyVariationsToDelete, extractLocaleFromPath } from '../utils.js';
import { getPromoNameFromPromoVariationPath, isPromoVariationPath } from '../promotions/promotion-model.js';

const ROW_CAP = 5;

const VARIATION_GROUPS = [
    { key: 'locale', label: 'Locale' },
    { key: 'grouped', label: 'Grouped' },
    { key: 'promo', label: 'Promo' },
    { key: 'other', label: 'Other' },
];

const BUCKET_LABELS = {
    promoProjects: 'Promo projects',
    bulkPublishProjects: 'Bulk publish projects',
    localizationProjects: 'Translation projects',
};

const plural = (count, noun) => `${count} ${noun}${count === 1 ? '' : 's'}`;

const lastSegment = (path) => path.split('/').pop();

/**
 * Body of the delete confirmation dialog: what deleting the fragment takes with it. Lists the
 * variations deleted with it, the Studio items that will no longer include it and the live pages
 * that requested it, from the result of `loadDeleteImpact`. Purely presentational: the editor owns the load, the heading and the buttons.
 */
export class MasDeleteImpact extends LitElement {
    static styles = styles;

    static properties = {
        fragment: { type: Object },
        variationsToDelete: { type: Array },
        impact: { type: Object },
        loading: { type: Boolean },
        isVariation: { type: Boolean },
        expandedGroups: { state: true },
    };

    #referenceTitles = new Map();
    #variationGroups = [];
    #studioItemCount = 0;
    #livePages = [];

    constructor() {
        super();
        this.variationsToDelete = [];
        this.impact = null;
        this.loading = false;
        this.isVariation = false;
        this.expandedGroups = new Set();
    }

    willUpdate(changedProperties) {
        if (changedProperties.has('fragment')) {
            this.#referenceTitles = new Map(this.fragment?.references?.map(({ path, title }) => [path, title]));
        }
        if (changedProperties.has('fragment') || changedProperties.has('variationsToDelete')) {
            this.expandedGroups = new Set();
            this.#variationGroups = this.#groupVariations();
        }
        if (changedProperties.has('impact')) {
            this.#studioItemCount = this.#buckets.reduce((count, bucket) => count + bucket.rows.length, 0);
            this.#livePages = this.impact?.usage?.available ? this.impact.usage.pages : [];
        }
    }

    get #noun() {
        if (this.isVariation) return 'variation';
        return this.fragment?.model?.path === COLLECTION_MODEL_PATH ? 'collection' : 'card';
    }

    #groupVariations() {
        const classified = classifyVariationsToDelete(this.fragment, this.variationsToDelete);
        const classifiedPaths = new Set(Object.values(classified).flat());
        const groups = { ...classified, other: this.variationsToDelete.filter((path) => !classifiedPaths.has(path)) };
        return VARIATION_GROUPS.filter(({ key }) => groups[key].length).map(({ key, label }) => ({
            key: `variations-${key}`,
            label,
            rows: groups[key].map((path) => ({ name: this.#variationName(path), path })),
        }));
    }

    get #buckets() {
        return this.impact?.buckets ?? [];
    }

    #variationName(path) {
        if (isPromoVariationPath(path)) return getPromoNameFromPromoVariationPath(path) ?? lastSegment(path);
        if (classifyVariationsToDelete(this.fragment, [path]).locale.length) return extractLocaleFromPath(path);
        return this.#referenceTitles.get(path) || lastSegment(path);
    }

    #viaLabel(via) {
        if (!via?.length) return null;
        const names = [...new Set(via.map((path) => this.#variationName(path)))];
        return `via ${names.join(', ')} variation${names.length === 1 ? '' : 's'}`;
    }

    async #toggleGroup(key) {
        const expandedGroups = new Set(this.expandedGroups);
        const expanding = !expandedGroups.has(key);
        if (expanding) expandedGroups.add(key);
        else expandedGroups.delete(key);
        this.expandedGroups = expandedGroups;
        if (!expanding) return;
        await this.updateComplete;
        const firstRevealed = this.shadowRoot.getElementById(`${key}-rows`).children[ROW_CAP];
        (firstRevealed.querySelector('a') ?? firstRevealed).focus();
    }

    #renderGroup(group, renderRow, titleId) {
        const expanded = this.expandedGroups.has(group.key);
        const rows = expanded ? group.rows : group.rows.slice(0, ROW_CAP);
        const labelId = group.label ? `${group.key}-label` : titleId;
        const rowsId = `${group.key}-rows`;
        return html`
            <div class="impact-group">
                ${group.label ? html`<h3 class="impact-group-label" id=${labelId}>${group.label}</h3>` : nothing}
                <ul class="impact-rows" id=${rowsId} aria-labelledby=${labelId}>
                    ${rows.map(renderRow)}
                </ul>
                ${group.rows.length > ROW_CAP
                    ? html`<sp-action-button
                          class="show-all"
                          quiet
                          size="s"
                          aria-controls=${rowsId}
                          aria-expanded=${String(expanded)}
                          aria-describedby=${labelId}
                          @click=${() => this.#toggleGroup(group.key)}
                      >
                          ${expanded ? 'Show less' : `Show all ${group.rows.length}`}
                      </sp-action-button>`
                    : nothing}
            </div>
        `;
    }

    #renderSection({ className, icon, title, count, hint, groups, renderRow, footnote }) {
        const titleId = `${className}-title`;
        return html`
            <section class="impact-section ${className}" aria-labelledby=${titleId}>
                <div class="impact-section-header">
                    ${icon}
                    <h2 class="impact-section-title" id=${titleId}>${title}</h2>
                    <sp-badge class="impact-count" size="s" variant="neutral">${count}</sp-badge>
                </div>
                ${hint ? html`<div class="impact-hint">${hint}</div>` : nothing}
                ${groups.map((group) => this.#renderGroup(group, renderRow, titleId))}
                ${footnote ? html`<div class="impact-footnote">${footnote}</div>` : nothing}
            </section>
        `;
    }

    #renderVariationRow = (row) => html`
        <li class="impact-row" tabindex="-1">
            <span class="impact-row-name">${row.name}</span>
            <span class="impact-row-meta">${row.path.replace(ROOT_PATH, '')}</span>
        </li>
    `;

    #renderReferenceRow = (row) => {
        const title = row.title ?? lastSegment(row.path);
        const meta = [row.locales?.join(', '), this.#viaLabel(row.via)].filter(Boolean).join(' · ');
        return html`
            <li class="impact-row" tabindex="-1">
                ${row.link
                    ? html`<a
                          class="impact-row-link"
                          href=${row.link}
                          target="_blank"
                          rel="noopener"
                          aria-label="${title} (opens in new tab)"
                      >
                          <span>${title}</span>
                          <sp-icon-open-in size="s"></sp-icon-open-in>
                      </a>`
                    : html`<span class="impact-row-name">${title}</span>`}
                ${meta ? html`<span class="impact-row-meta">${meta}</span>` : nothing}
            </li>
        `;
    };

    #renderPageRow = (page) => {
        const label = page.url.replace(/^https?:\/\//, '');
        const meta = [page.locale, page.region, `${page.requests.toLocaleString()} req`, this.#viaLabel(page.via)]
            .filter(Boolean)
            .join(' · ');
        return html`
            <li class="impact-row" tabindex="-1">
                <a
                    class="impact-row-link"
                    href=${page.url}
                    target="_blank"
                    rel="noopener"
                    aria-label="${label} (opens in new tab)"
                >
                    <span>${label}</span>
                    <sp-icon-open-in size="s"></sp-icon-open-in>
                </a>
                <span class="impact-row-meta">${meta}</span>
            </li>
        `;
    };

    get #variationsSection() {
        if (!this.variationsToDelete.length) return nothing;
        return this.#renderSection({
            className: 'variations',
            icon: html`<sp-icon-delete size="s"></sp-icon-delete>`,
            title: 'Variations deleted with it',
            count: this.variationsToDelete.length,
            groups: this.#variationGroups,
            renderRow: this.#renderVariationRow,
        });
    }

    get #removedFromSection() {
        const count = this.#studioItemCount;
        if (!count) return nothing;
        return this.#renderSection({
            className: 'removed-from',
            icon: html`<sp-icon-table size="s"></sp-icon-table>`,
            title: 'Removed from',
            count,
            hint: `These items will no longer include this ${this.#noun}${this.variationsToDelete.length ? ' or its variations' : ''}.`,
            groups: this.#buckets.map((bucket) => ({
                key: `bucket-${bucket.key}`,
                label: BUCKET_LABELS[bucket.key] ?? bucket.label,
                rows: bucket.rows,
            })),
            renderRow: this.#renderReferenceRow,
        });
    }

    get #livePagesSection() {
        const count = this.#livePages.length;
        if (!count) return nothing;
        const { updatedAt } = this.impact.usage;
        return this.#renderSection({
            className: 'live-pages',
            icon: html`<sp-icon-globe-grid size="s"></sp-icon-globe-grid>`,
            title: 'Live pages showing it',
            count,
            groups: [{ key: 'live-pages', rows: this.#livePages }],
            renderRow: this.#renderPageRow,
            footnote: `From CDN traffic.${updatedAt ? ` Updated ${new Date(updatedAt).toLocaleString()}.` : ''}`,
        });
    }

    get #summary() {
        const noun = this.#noun;
        const variationCount = this.variationsToDelete.length;
        const studioItemCount = this.#studioItemCount;
        const livePageCount = this.#livePages.length;
        const parentLink = this.isVariation ? html` Its parent's variation link is removed.` : nothing;
        if (!variationCount && !studioItemCount && !livePageCount && !this.#lookupFailed) {
            return html`<p class="impact-summary">Nothing else uses this ${noun}.${parentLink}</p>`;
        }
        return html`<p class="impact-summary">
            This deletes the
            ${noun}${variationCount
                ? html` and <strong>${plural(variationCount, 'variation')}</strong>`
                : nothing}${studioItemCount
                ? html`${variationCount ? ',' : ''} and removes ${variationCount ? 'them' : 'it'} from
                      <strong>${plural(studioItemCount, 'Studio item')}</strong>`
                : nothing}.${livePageCount
                ? html` <strong>${plural(livePageCount, 'live page')}</strong> showed ${variationCount ? 'them' : 'it'} in the
                      last 7 days.`
                : nothing}${parentLink}
        </p>`;
    }

    get #lookupFailed() {
        return Boolean(
            this.impact?.failedTargets?.length ||
                this.impact?.promotionLookupFailed ||
                this.impact?.parentLookupFailed ||
                this.impact?.usage?.available === false,
        );
    }

    get #warnings() {
        const failedCount = this.impact?.failedTargets?.length ?? 0;
        const messages = [];
        if (failedCount) {
            messages.push(`Couldn't check ${failedCount} of ${this.impact.total} items. The impact list may be incomplete.`);
        }
        if (this.impact?.promotionLookupFailed) messages.push('Promo project lookup unavailable.');
        if (this.impact?.parentLookupFailed) messages.push('Parent lookup unavailable. The impact list may be incomplete.');
        if (this.impact?.usage?.available === false) messages.push('Live page data unavailable.');
        if (!messages.length) return nothing;
        return html`<div class="impact-warning">${messages.map((message) => html`<p>${message}</p>`)}</div>`;
    }

    get #loadingBox() {
        const variationCount = this.variationsToDelete.length;
        const checked = this.impact?.checked ?? 0;
        const total = this.impact?.total ?? variationCount + 1;
        return html`<div class="impact-box impact-loading">
            <sp-progress-circle indeterminate size="s" aria-hidden="true"></sp-progress-circle>
            <span
                >Checking usages of the ${this.#noun}${variationCount ? ` and ${plural(variationCount, 'variation')}` : ''}…
                <span aria-hidden="true">(${checked} of ${total})</span></span
            >
        </div>`;
    }

    get #details() {
        const variationsSection = this.#variationsSection;
        const removedFromSection = this.#removedFromSection;
        const livePagesSection = this.#livePagesSection;
        const hasImpact = [variationsSection, removedFromSection, livePagesSection].some((section) => section !== nothing);
        return html`
            ${hasImpact
                ? html`<div class="impact-box" role="region" aria-label="Deletion impact" tabindex="0">
                      ${variationsSection} ${removedFromSection} ${livePagesSection}
                  </div>`
                : nothing}
            <div class="irreversible">
                <sp-icon-alert size="s"></sp-icon-alert>
                <span>This can't be undone.</span>
            </div>
        `;
    }

    render() {
        return html`
            <div role="status">${this.loading ? this.#loadingBox : html`${this.#summary} ${this.#warnings}`}</div>
            ${this.loading ? nothing : this.#details}
        `;
    }
}

customElements.define('mas-delete-impact', MasDeleteImpact);
