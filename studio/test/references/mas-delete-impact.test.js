import { fixture, html, expect } from '@open-wc/testing';
import { sendKeys } from '@web/test-runner-commands';
import '../../src/swc.js';
import '../../src/references/mas-delete-impact.js';
import { COLLECTION_MODEL_PATH } from '../../src/constants.js';

const ROOT = '/content/dam/mas/acom';
const card = { id: 'card-id', path: `${ROOT}/en_US/my-card`, references: [] };
const EN_CA_PATH = `${ROOT}/en_CA/my-card`;
const PZN_PATH = `${ROOT}/en_US/pzn/my-card-ua`;
const PROMO_PATH = `${ROOT}/en_US/promotions/black-friday/my-card`;

const row = (title, extra = {}) => ({ title, path: `${ROOT}/en_US/${title}`, link: null, via: [], ...extra });
const impact = (buckets = [], extra = {}) => ({ buckets, checked: 1, total: 1, failedTargets: [], ...extra });

describe('mas-delete-impact', () => {
    const mount = ({ fragment = card, variationsToDelete = [], value = impact(), loading = false, isVariation = false } = {}) =>
        fixture(
            html`<mas-delete-impact
                .fragment=${fragment}
                .variationsToDelete=${variationsToDelete}
                .impact=${value}
                .loading=${loading}
                .isVariation=${isVariation}
            ></mas-delete-impact>`,
        );
    const text = (el, selector = ':host') =>
        (selector === ':host' ? el.shadowRoot : el.shadowRoot.querySelector(selector))?.textContent.replace(/\s+/g, ' ').trim();
    const sections = (el) => [...el.shadowRoot.querySelectorAll('.impact-section')].map((s) => s.classList[1]);

    describe('summary', () => {
        it('says nothing else uses a card without impact, and renders no sections', async () => {
            const el = await mount();

            expect(text(el, '.impact-summary')).to.equal('Nothing else uses this card.');
            expect(el.shadowRoot.querySelector('.impact-box')).to.be.null;
        });

        it('names a collection by its model', async () => {
            const el = await mount({ fragment: { ...card, model: { path: COLLECTION_MODEL_PATH } } });

            expect(text(el, '.impact-summary')).to.equal('Nothing else uses this collection.');
        });

        it('counts the variations and the Studio items', async () => {
            const el = await mount({
                variationsToDelete: [EN_CA_PATH],
                value: impact([{ key: 'collections', label: 'Collections', rows: [row('a'), row('b')] }]),
            });

            expect(text(el, '.impact-summary')).to.equal(
                'This deletes the card and 1 variation, and removes them from 2 Studio items.',
            );
            const counts = [...el.shadowRoot.querySelectorAll('.impact-summary strong')].map((s) => s.textContent.trim());
            expect(counts).to.deep.equal(['1 variation', '2 Studio items']);
            expect(sections(el)).to.deep.equal(['variations', 'removed-from']);
        });

        it('lists only the variations when no Studio item uses them', async () => {
            const el = await mount({ variationsToDelete: [EN_CA_PATH, PZN_PATH] });

            expect(text(el, '.impact-summary')).to.equal('This deletes the card and 2 variations.');
            expect(sections(el)).to.deep.equal(['variations']);
        });

        it('lists only the Studio items when nothing is deleted with the card', async () => {
            const el = await mount({ value: impact([{ key: 'collections', label: 'Collections', rows: [row('a')] }]) });

            expect(text(el, '.impact-summary')).to.equal('This deletes the card and removes it from 1 Studio item.');
            expect(sections(el)).to.deep.equal(['removed-from']);
        });

        it('does not claim nothing uses the card when a lookup failed', async () => {
            const el = await mount({ value: impact([], { failedTargets: [card.path] }) });

            expect(text(el, '.impact-summary')).to.equal('This deletes the card.');
        });

        it("adds that the parent's variation link is removed when deleting a variation", async () => {
            const el = await mount({ fragment: { ...card, path: EN_CA_PATH }, isVariation: true });

            expect(text(el, '.impact-summary')).to.equal(
                "Nothing else uses this variation. Its parent's variation link is removed.",
            );
        });
    });

    it('groups the variations by type, each with its name and path', async () => {
        const el = await mount({ variationsToDelete: [PROMO_PATH, EN_CA_PATH, PZN_PATH] });

        const groups = [...el.shadowRoot.querySelectorAll('.variations .impact-group')].map((group) => ({
            label: group.querySelector('.impact-group-label').textContent.trim(),
            rows: [...group.querySelectorAll('.impact-row')].map((r) => r.textContent.replace(/\s+/g, ' ').trim()),
        }));
        expect(groups).to.deep.equal([
            { label: 'Locale', rows: ['en_CA /acom/en_CA/my-card'] },
            { label: 'Grouped', rows: ['my-card-ua /acom/en_US/pzn/my-card-ua'] },
            { label: 'Promo', rows: ['black-friday /acom/en_US/promotions/black-friday/my-card'] },
        ]);
        expect(text(el, '.variations .impact-count')).to.equal('3');
    });

    it('names a grouped variation by its reference title', async () => {
        const el = await mount({
            fragment: { ...card, references: [{ path: PZN_PATH, title: 'Students' }] },
            variationsToDelete: [PZN_PATH],
        });

        expect(text(el, '.variations .impact-row')).to.equal('Students /acom/en_US/pzn/my-card-ua');
    });

    it('lists variations of no known type under Other, capped with "Show all"', async () => {
        const others = Array.from({ length: 7 }, (_, i) => `${ROOT}/en_US/other-card-${i}`);
        const el = await mount({ variationsToDelete: others });
        const rowCount = () => el.shadowRoot.querySelectorAll('.variations .impact-row').length;

        expect(text(el, '.variations .impact-group-label')).to.equal('Other');
        expect(text(el, '.variations .impact-row')).to.equal('other-card-0 /acom/en_US/other-card-0');
        expect(rowCount()).to.equal(5);
        el.shadowRoot.querySelector('.variations .show-all').click();
        await el.updateComplete;

        expect(rowCount()).to.equal(7);
    });

    for (const title of ['Related card', '']) {
        it(`names Other variations by ${title ? 'reference title' : 'slug'} in rows and via labels`, async () => {
            const path = `${ROOT}/en_US/other-card`;
            const el = await mount({
                fragment: { ...card, references: [{ path, title }] },
                variationsToDelete: [path],
                value: impact([{ key: 'collections', label: 'Collections', rows: [row('plans', { via: [path] })] }]),
            });

            const name = title || 'other-card';
            expect(text(el, '.variations .impact-row')).to.equal(`${name} /acom/en_US/other-card`);
            expect(text(el, '.removed-from .impact-row-meta')).to.equal(`via ${name} variation`);
        });
    }

    it('lets the keyboard reach the scrollable impact box when it holds no focusable rows', async () => {
        const el = await mount({ variationsToDelete: [EN_CA_PATH] });

        await sendKeys({ press: 'Tab' });

        const box = el.shadowRoot.querySelector('.impact-box');
        expect(el.shadowRoot.activeElement).to.equal(box);
        expect(box.getAttribute('role')).to.equal('region');
        expect(box.getAttribute('aria-label')).to.equal('Deletion impact');
    });

    it('names each variation a Studio item was reached through once, pluralized', async () => {
        const otherPznPath = `${ROOT}/en_US/pzn/my-card-ua-2`;
        const el = await mount({
            fragment: {
                ...card,
                references: [
                    { path: PZN_PATH, title: 'Students' },
                    { path: otherPznPath, title: 'Students' },
                ],
            },
            value: impact([
                {
                    key: 'collections',
                    label: 'Collections',
                    rows: [row('plans', { via: [EN_CA_PATH, PZN_PATH, otherPznPath] })],
                },
            ]),
        });

        expect(text(el, '.removed-from .impact-row-meta')).to.equal('via en_CA, Students variations');
    });

    it('links each Studio item and shows its locales and the variations it was reached through', async () => {
        const el = await mount({
            variationsToDelete: [EN_CA_PATH],
            value: impact([
                {
                    key: 'collections',
                    label: 'Collections',
                    rows: [row('plans', { link: 'https://mas.adobe.com/x', locales: ['en_US', 'en_CA'], via: [EN_CA_PATH] })],
                },
                { key: 'promoProjects', label: 'Promo Project', rows: [row('black-friday')] },
            ]),
        });

        const link = el.shadowRoot.querySelector('.removed-from a.impact-row-link');
        expect(link.href).to.equal('https://mas.adobe.com/x');
        expect(link.target).to.equal('_blank');
        expect(link.getAttribute('aria-label')).to.equal('plans (opens in new tab)');
        expect(text(el, '.removed-from .impact-row-meta')).to.equal('en_US, en_CA · via en_CA variation');
        const labels = [...el.shadowRoot.querySelectorAll('.removed-from .impact-group-label')].map((l) => l.textContent);
        expect(labels).to.deep.equal(['Collections', 'Promo projects']);
        expect(text(el, '.removed-from .impact-hint')).to.equal(
            'These items will no longer include this card or its variations.',
        );
    });

    it('shows the first 5 rows of a group, then all of them on "Show all", focusing the first revealed link', async () => {
        const rows = Array.from({ length: 7 }, (_, i) => row(`collection-${i}`, { link: `https://mas.adobe.com/${i}` }));
        const el = await mount({ value: impact([{ key: 'collections', label: 'Collections', rows }]) });
        const rowCount = () => el.shadowRoot.querySelectorAll('.removed-from .impact-row').length;

        expect(rowCount()).to.equal(5);
        const showAll = el.shadowRoot.querySelector('.show-all');
        expect(showAll.textContent.trim()).to.equal('Show all 7');
        expect(showAll.getAttribute('aria-expanded')).to.equal('false');
        const describedBy = el.shadowRoot.getElementById(showAll.getAttribute('aria-describedby'));
        expect(describedBy.textContent).to.equal('Collections');
        const controlled = el.shadowRoot.getElementById(showAll.getAttribute('aria-controls'));
        expect(controlled.classList.contains('impact-rows')).to.be.true;
        showAll.click();
        await el.updateComplete;

        expect(rowCount()).to.equal(7);
        expect(showAll.getAttribute('aria-expanded')).to.equal('true');
        expect(el.shadowRoot.activeElement).to.equal(controlled.children[5].querySelector('a'));
    });

    it('toggles "Show all" from the keyboard with Enter and Space, focusing the first revealed row', async () => {
        const rows = Array.from({ length: 7 }, (_, i) => row(`collection-${i}`));
        const el = await mount({ value: impact([{ key: 'collections', label: 'Collections', rows }]) });
        const showAll = el.shadowRoot.querySelector('.show-all');
        const rowCount = () => el.shadowRoot.querySelectorAll('.removed-from .impact-row').length;

        showAll.focus();
        await sendKeys({ press: 'Enter' });
        await el.updateComplete;

        expect(rowCount()).to.equal(7);
        expect(showAll.getAttribute('aria-expanded')).to.equal('true');
        expect(showAll.textContent.trim()).to.equal('Show less');
        expect(el.shadowRoot.activeElement).to.equal(el.shadowRoot.querySelectorAll('.removed-from .impact-row')[5]);

        showAll.focus();
        await sendKeys({ press: 'Space' });
        await el.updateComplete;

        expect(rowCount()).to.equal(5);
        expect(showAll.getAttribute('aria-expanded')).to.equal('false');
    });

    it('collapses the expanded groups when the fragment or its variations change', async () => {
        const rows = Array.from({ length: 7 }, (_, i) => row(`collection-${i}`));
        const el = await mount({ value: impact([{ key: 'collections', label: 'Collections', rows }]) });
        const rowCount = () => el.shadowRoot.querySelectorAll('.removed-from .impact-row').length;
        el.shadowRoot.querySelector('.show-all').click();
        await el.updateComplete;

        el.variationsToDelete = [EN_CA_PATH];
        await el.updateComplete;

        expect(rowCount()).to.equal(5);
    });

    describe('loading', () => {
        it('shows the progress and hides the impact and the irreversible line', async () => {
            const el = await mount({
                variationsToDelete: [EN_CA_PATH, PZN_PATH, PROMO_PATH],
                value: { checked: 2, total: 4 },
                loading: true,
            });

            expect(text(el)).to.equal('Checking usages of the card and 3 variations… (2 of 4)');
            expect(el.shadowRoot.querySelector('sp-progress-circle')).to.exist;
            expect(el.shadowRoot.querySelector('.irreversible')).to.be.null;
        });

        it('shows the irreversible line once loaded', async () => {
            const el = await mount();

            expect(text(el, '.irreversible')).to.equal("This can't be undone.");
        });

        it('keeps the status region mounted so the result is announced', async () => {
            const el = await mount({ value: { checked: 0, total: 1 }, loading: true });
            const status = el.shadowRoot.querySelector('[role="status"]');

            el.impact = impact();
            el.loading = false;
            await el.updateComplete;

            expect(el.shadowRoot.querySelector('[role="status"]')).to.equal(status);
            expect(status.querySelector('.impact-summary')).to.exist;
        });
    });

    it('warns that the list may be incomplete when some lookups failed', async () => {
        const el = await mount({
            variationsToDelete: [EN_CA_PATH],
            value: impact([], {
                total: 2,
                failedTargets: [EN_CA_PATH],
                promotionLookupFailed: true,
                parentLookupFailed: true,
            }),
        });

        const messages = [...el.shadowRoot.querySelectorAll('.impact-warning p')].map((p) => p.textContent);
        expect(messages).to.deep.equal([
            "Couldn't check 1 of 2 items. The impact list may be incomplete.",
            'Promo project lookup unavailable.',
            'Parent lookup unavailable. The impact list may be incomplete.',
        ]);
    });

    describe('live pages', () => {
        const page = (path, requests, extra = {}) => ({
            url: `https://www.adobe.com/${path}`,
            locale: 'en_US',
            requests,
            countries: ['us'],
            region: 'LATAM/Americas',
            via: [],
            ...extra,
        });
        const usage = (pages, updatedAt = '2026-12-01T10:00:00.000Z') => ({ available: true, updatedAt, pages });

        it('lists each page as a link with its locale, region, requests and the variation it came through', async () => {
            const el = await mount({
                variationsToDelete: [EN_CA_PATH],
                value: impact([], { usage: usage([page('plans', 1200), page('ca/plans', 7, { via: [EN_CA_PATH] })]) }),
            });

            expect(sections(el)).to.deep.equal(['variations', 'live-pages']);
            const rows = [...el.shadowRoot.querySelectorAll('.live-pages .impact-row')];
            const link = rows[0].querySelector('a');
            expect(link.getAttribute('href')).to.equal('https://www.adobe.com/plans');
            expect(link.target).to.equal('_blank');
            expect(link.textContent.trim()).to.equal('www.adobe.com/plans');
            expect(rows.map((r) => r.querySelector('.impact-row-meta').textContent)).to.deep.equal([
                `en_US · LATAM/Americas · ${(1200).toLocaleString()} req`,
                'en_US · LATAM/Americas · 7 req · via en_CA variation',
            ]);
            expect(text(el, '.live-pages .impact-footnote')).to.equal(
                `From CDN traffic. Updated ${new Date('2026-12-01T10:00:00.000Z').toLocaleString()}.`,
            );
        });

        it('names same-URL page links apart by locale', async () => {
            const el = await mount({
                value: impact([], { usage: usage([page('plans', 5), page('plans', 3, { locale: 'fr_FR' })]) }),
            });

            const labels = [...el.shadowRoot.querySelectorAll('.live-pages a.impact-row-link')].map((a) =>
                a.getAttribute('aria-label'),
            );
            expect(labels).to.deep.equal([
                'www.adobe.com/plans, en_US (opens in new tab)',
                'www.adobe.com/plans, fr_FR (opens in new tab)',
            ]);
        });

        it('counts the live pages in the summary', async () => {
            const el = await mount({ value: impact([], { usage: usage([page('a', 3), page('b', 1)]) }) });

            expect(text(el, '.impact-summary')).to.equal('This deletes the card. 2 live pages showed it in the last 7 days.');
        });

        it('caps the pages at 5 rows with "Show all"', async () => {
            const pages = Array.from({ length: 7 }, (_, index) => page(`p${index}`, 10 - index));
            const el = await mount({ value: impact([], { usage: usage(pages) }) });

            expect(el.shadowRoot.querySelectorAll('.live-pages .impact-row')).to.have.length(5);
            expect(text(el, '.live-pages .show-all')).to.equal('Show all 7');
            expect(el.shadowRoot.querySelector('.live-pages .impact-group-label')).to.be.null;
        });

        it('hides the section when no page requested the card', async () => {
            const el = await mount({ value: impact([], { usage: usage([]) }) });

            expect(text(el, '.impact-summary')).to.equal('Nothing else uses this card.');
            expect(sections(el)).to.deep.equal([]);
        });

        it('warns when live page data is unavailable', async () => {
            const el = await mount({ value: impact([], { usage: { available: false } }) });

            expect(text(el, '.impact-warning')).to.equal('Live page data unavailable.');
            expect(text(el, '.impact-summary')).to.not.include('Nothing else uses');
        });
    });
});
