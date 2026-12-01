import { css } from 'lit';

export const styles = css`
    :host {
        display: block;
        font-size: var(--spectrum-font-size-100);
        color: var(--spectrum-gray-800);
    }

    .impact-summary {
        margin: 0 0 var(--spectrum-spacing-300);
        line-height: 1.5;
    }

    .impact-summary strong {
        color: var(--spectrum-gray-900);
    }

    .impact-box {
        box-sizing: border-box;
        max-height: 50vh;
        overflow-y: auto;
        padding: 0 var(--spectrum-spacing-300);
        background: var(--spectrum-gray-50);
        border: 1px solid var(--spectrum-gray-200);
        border-radius: var(--spectrum-corner-radius-200);
    }

    .impact-box:focus-visible {
        outline: 2px solid var(--spectrum-focus-indicator-color);
        outline-offset: 2px;
    }

    .impact-loading {
        display: flex;
        align-items: center;
        gap: var(--spectrum-spacing-200);
        padding: var(--spectrum-spacing-400);
    }

    .impact-section {
        padding: var(--spectrum-spacing-300) 0;
    }

    .impact-section + .impact-section {
        border-top: 1px solid var(--spectrum-gray-200);
    }

    .impact-section-header {
        display: flex;
        align-items: center;
        gap: var(--spectrum-spacing-100);
        color: var(--spectrum-gray-900);
    }

    .impact-section-title {
        flex: 1;
        margin: 0;
        font-size: inherit;
        font-weight: 700;
    }

    .impact-hint {
        margin-top: var(--spectrum-spacing-100);
    }

    .impact-group {
        margin-top: var(--spectrum-spacing-200);
    }

    .impact-group-label {
        margin: 0;
        font-size: var(--spectrum-font-size-75);
        font-weight: 700;
        letter-spacing: 0.06em;
        text-transform: uppercase;
        color: var(--spectrum-gray-700);
    }

    .impact-rows {
        margin: var(--spectrum-spacing-75) 0 0;
        padding: 0;
        list-style: none;
    }

    .impact-row {
        display: flex;
        justify-content: space-between;
        align-items: baseline;
        gap: var(--spectrum-spacing-300);
        padding: var(--spectrum-spacing-50) 0;
    }

    .impact-row-name,
    .impact-row-link {
        min-width: 0;
        overflow-wrap: anywhere;
    }

    .impact-row-link {
        display: inline-flex;
        align-items: center;
        gap: var(--spectrum-spacing-75);
        min-height: 24px;
        color: var(--spectrum-blue-900);
        text-decoration: none;
    }

    .impact-row-link:hover {
        text-decoration: underline;
    }

    .impact-row-meta {
        flex-shrink: 0;
        max-width: 60%;
        text-align: end;
        overflow-wrap: anywhere;
        color: var(--spectrum-neutral-subdued-content-color-default);
    }

    .impact-footnote {
        margin-top: var(--spectrum-spacing-100);
        font-size: var(--spectrum-font-size-75);
        color: var(--spectrum-neutral-subdued-content-color-default);
    }

    .show-all {
        margin-top: var(--spectrum-spacing-50);
        --mod-actionbutton-content-color-default: var(--spectrum-blue-900);
    }

    .impact-warning {
        margin-bottom: var(--spectrum-spacing-300);
        color: var(--spectrum-notice-color-900);
    }

    .impact-warning p {
        margin: 0;
    }

    .irreversible {
        display: flex;
        align-items: center;
        gap: var(--spectrum-spacing-100);
        margin-top: var(--spectrum-spacing-300);
        font-weight: 700;
        color: var(--spectrum-negative-content-color-default);
    }

    .irreversible sp-icon-alert {
        color: var(--spectrum-negative-visual-color);
    }
`;
