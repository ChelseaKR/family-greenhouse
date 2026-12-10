import { Link } from 'react-router';
import { Trans, useTranslation } from 'react-i18next';
import { LegalShell } from './LegalShell';
import { HELLO_EMAIL, HELLO_MAILTO, SUPPORT_EMAIL, SUPPORT_MAILTO } from './contacts';
import { useMetaTags } from '@/hooks/useMetaTags';

const AWS_DATA_PRIVACY_URL = 'https://aws.amazon.com/compliance/data-privacy/';

/**
 * Privacy policy. Honest, plain-language version — not the
 * boilerplate-from-a-template variety. Tracks our actual data practices:
 * what we collect, why, who we share with, and the user's rights. Updates
 * here should bump the effective date. Between a text change and the release
 * that ships it the date is `UNRELEASED_EFFECTIVE_DATE`; the release PR sets
 * it to that release's date. Nothing checks this for the Privacy page
 * (scripts/check-terms-effective-date.mjs covers the Terms only).
 *
 * There is no in-app policy-change banner, and since #714 this page no longer
 * says there is: `legal.privacy.changes.body` promises the effective date and
 * the public revision history, which are the two things that exist. A
 * policy-version + first-login banner was the alternative repair; #714 chose
 * the narrower sentences instead and #710 closes on that basis, so the banner
 * is not built, not planned, and not tracked anywhere. (This comment once
 * pointed at docs/roadmap.md, which never mentioned it.) If it is ever built,
 * the in-app assertions in backend/tests/unit/config/priceChangeNotice.test.ts
 * are the ones to delete in that change.
 *
 * App-store reviewers (Apple/Google) expect a public privacy URL; this
 * is it. Keep the language readable enough that a non-lawyer can
 * understand what they're agreeing to.
 *
 * Every sentence lives in the `legal.privacy.*` catalog keys; this file is
 * structure only. Wording changes go in both locales (docs/i18n.md).
 */
export function PrivacyPage() {
  const { t } = useTranslation();
  useMetaTags({
    title: t('legal.privacy.metaTitle'),
    description: t('legal.privacy.metaDescription'),
  });

  const strong = { strong: <strong /> };
  const supportLink = <a href={SUPPORT_MAILTO}>{SUPPORT_EMAIL}</a>;

  return (
    <LegalShell title={t('legal.privacy.title')} effectiveDate="2026-11-17">
      <p className="lead">
        <Trans
          i18nKey="legal.privacy.lead"
          values={{ helloEmail: HELLO_EMAIL }}
          components={{ helloLink: <a href={HELLO_MAILTO}>{HELLO_EMAIL}</a> }}
        />
      </p>

      <h2>{t('legal.privacy.collect.heading')}</h2>
      <p>{t('legal.privacy.collect.intro')}</p>
      <ul>
        <li>
          <Trans i18nKey="legal.privacy.collect.account" components={strong} />
        </li>
        <li>
          <Trans i18nKey="legal.privacy.collect.plantData" components={strong} />
        </li>
        <li>
          <Trans i18nKey="legal.privacy.collect.location" components={strong} />
        </li>
        <li>
          <Trans i18nKey="legal.privacy.collect.phone" components={strong} />
        </li>
        <li>
          <Trans
            i18nKey="legal.privacy.collect.timeZone"
            components={{ strong: <strong />, em: <em /> }}
          />
        </li>
        <li>
          <Trans i18nKey="legal.privacy.collect.notificationCredentials" components={strong} />
        </li>
        <li>
          <Trans i18nKey="legal.privacy.collect.chat" components={strong} />
        </li>
        <li>
          <Trans i18nKey="legal.privacy.collect.caretaker" components={strong} />
        </li>
        <li>
          <Trans i18nKey="legal.privacy.collect.auditLog" components={strong} />
        </li>
        <li>
          <Trans i18nKey="legal.privacy.collect.ageRange" components={strong} />
        </li>
      </ul>

      <p>{t('legal.privacy.collect.telemetryIntro')}</p>
      <ul>
        <li>
          <Trans i18nKey="legal.privacy.collect.telemetryEvents" components={{ code: <code /> }} />
        </li>
        <li>{t('legal.privacy.collect.telemetryRum')}</li>
        <li>
          <Trans
            i18nKey="legal.privacy.collect.googleAnalytics"
            components={{ strong: <strong />, code: <code /> }}
          />
        </li>
      </ul>
      <p>
        <Trans i18nKey="legal.privacy.collect.optOut" components={{ code: <code />, em: <em /> }} />
      </p>

      <h2>{t('legal.privacy.thirdParties.heading')}</h2>
      <p>{t('legal.privacy.thirdParties.intro')}</p>
      <ul>
        <li>
          <Trans
            i18nKey="legal.privacy.thirdParties.aws"
            components={{
              strong: <strong />,
              // eslint-disable-next-line jsx-a11y/anchor-has-content -- link text is the <awsLink> span of the catalog string
              awsLink: <a href={AWS_DATA_PRIVACY_URL} />,
            }}
          />
        </li>
        <li>
          <Trans i18nKey="legal.privacy.thirdParties.bedrock" components={strong} />
        </li>
        <li>
          <Trans i18nKey="legal.privacy.thirdParties.stripe" components={strong} />
        </li>
        <li>
          <Trans i18nKey="legal.privacy.thirdParties.appleInAppPurchase" components={strong} />
        </li>
        <li>
          <Trans i18nKey="legal.privacy.thirdParties.plantId" components={strong} />
        </li>
        <li>
          <Trans i18nKey="legal.privacy.thirdParties.perenual" components={strong} />
        </li>
        <li>
          <Trans i18nKey="legal.privacy.thirdParties.openWeatherMap" components={strong} />
        </li>
        <li>
          <Trans
            i18nKey="legal.privacy.thirdParties.posthog"
            values={{ supportEmail: SUPPORT_EMAIL }}
            components={{ strong: <strong />, code: <code />, supportLink }}
          />
        </li>
        <li>
          <Trans
            i18nKey="legal.privacy.thirdParties.googleAnalytics"
            components={{ strong: <strong />, code: <code /> }}
          />
        </li>
        <li>
          <Trans i18nKey="legal.privacy.thirdParties.push" components={strong} />
        </li>
        <li>
          <Trans i18nKey="legal.privacy.thirdParties.sentry" components={strong} />
        </li>
      </ul>
      <p>{t('legal.privacy.thirdParties.noSale')}</p>

      <h2>{t('legal.privacy.household.heading')}</h2>
      <p>{t('legal.privacy.household.body')}</p>

      <h2>{t('legal.privacy.sitter.heading')}</h2>
      <p>{t('legal.privacy.sitter.body')}</p>

      <h2>{t('legal.privacy.otherLinks.heading')}</h2>
      <p>{t('legal.privacy.otherLinks.body')}</p>
      <h2>{t('legal.privacy.rights.heading')}</h2>
      <ul>
        <li>
          <Trans
            i18nKey="legal.privacy.rights.export"
            components={{ strong: <strong />, em: <em /> }}
          />
        </li>
        <li>
          <Trans
            i18nKey="legal.privacy.rights.delete"
            components={{
              strong: <strong />,
              em: <em />,
              deletionLink: <Link to="/account-deletion" />,
            }}
          />
        </li>
        <li>
          <Trans
            i18nKey="legal.privacy.rights.access"
            values={{ supportEmail: SUPPORT_EMAIL }}
            components={{ strong: <strong />, supportLink }}
          />
        </li>
      </ul>

      <h2>{t('legal.privacy.children.heading')}</h2>
      <p>
        <Trans
          i18nKey="legal.privacy.children.body"
          values={{ supportEmail: SUPPORT_EMAIL }}
          components={{ supportLink }}
        />
      </p>

      <h2>{t('legal.privacy.changes.heading')}</h2>
      <p>{t('legal.privacy.changes.body')}</p>
    </LegalShell>
  );
}
