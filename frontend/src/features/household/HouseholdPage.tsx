import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Trans, useTranslation } from 'react-i18next';
import {
  ArrowUpOnSquareIcon,
  ClipboardDocumentIcon,
  EnvelopeIcon,
  UserPlusIcon,
  TrashIcon,
} from '@heroicons/react/24/outline';
import { useAuthStore } from '@/store/authStore';
import { isNativeApp } from '@/lib/platform';
import { shareLinkNatively } from '@/services/nativeShare';
import { householdService, type InviteEmailStatus } from '@/services/householdService';
import { climateService } from '@/services/climateService';
import { Input } from '@/components/Input';
import { EmptyMembers } from '@/components/illustrations/EmptyMembers';
import { Button } from '@/components/Button';
import { Card, CardHeader } from '@/components/Card';
import { PageHeader } from '@/components/PageHeader';
import { LoadingSpinner } from '@/components/LoadingSpinner';
import { HouseholdSkeleton } from '@/components/Skeleton';
import { Alert } from '@/components/Alert';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { getErrorMessage } from '@/services/api';
import { toast } from '@/store/toastStore';
import clsx from 'clsx';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';
import { useActiveHousehold } from '@/hooks/useActiveHousehold';
import { useConfirmAction } from '@/hooks/useConfirmAction';
import { useIsHouseholdAdmin } from '@/hooks/useActiveHouseholdRole';
import { MemberVacation } from './MemberVacation';
import { useVacationWindows } from './useVacationWindows';
import { SitterLinksCard } from './SitterLinksCard';
import { CaretakerSeatsCard } from './CaretakerSeatsCard';
import { CareLoadCard } from './CareLoadCard';
import { AutoHandoffCard } from './AutoHandoffCard';
import { HouseholdTimeZoneCard } from './HouseholdTimeZoneCard';
import { LeaveHouseholdCard } from './LeaveHouseholdCard';
import { HouseholdAuditCard } from './HouseholdAuditCard';
import { PlanCapPrompt } from '@/features/billing/PlanCapPrompt';

/**
 * A fresh page per household. Switching with this page open kept its state: an
 * invite or sitter link made for one home stayed on screen under the next
 * home's name, ready to share with the wrong people.
 */
export function HouseholdPage() {
  const { householdId } = useActiveHousehold();
  return <HouseholdPageContent key={householdId ?? 'none'} />;
}

function HouseholdPageContent() {
  const { t, i18n } = useTranslation();
  useDocumentTitle(t('nav.household'));
  const user = useAuthStore((state) => state.user);
  // Operate on the ACTIVE household (multi-household users can switch);
  // user.householdId is only the Cognito-claim default.
  const { householdId, householdQuery } = useActiveHousehold();
  const queryClient = useQueryClient();
  // `?away=1` is the dashboard's "Going away soon?" card (GoingAwaySoonCard):
  // open on the sitter-link form, with the trip offer for a free household.
  const [searchParams] = useSearchParams();
  const awayEntry = searchParams.get('away') === '1';
  const [inviteLink, setInviteLink] = useState<string | null>(null);
  // A link admits up to five people, an emailed invitation one; the line
  // under the link says which this is.
  const [inviteLinkKind, setInviteLinkKind] = useState<'link' | 'email'>('link');
  // Set once the admin has turned the household's invites off on this visit,
  // and cleared when they make a new one.
  const [invitesTurnedOff, setInvitesTurnedOff] = useState(false);
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState(false);
  // In the native shells the invite goes out through the share sheet.
  const native = isNativeApp();
  const [inviteEmailDraft, setInviteEmailDraft] = useState('');
  // What the server actually did with the last emailed invite. Held so the UI
  // can say "we could not send it, here is the link" rather than implying a
  // delivery that did not happen.
  const [inviteEmailStatus, setInviteEmailStatus] = useState<InviteEmailStatus | null>(null);
  const [memberToRemove, setMemberToRemove] = useState<string | null>(null);

  const {
    data: household,
    isLoading,
    error,
  } = useQuery(
    householdQuery(
      (hh) => ['household', hh],
      (hh) => householdService.getHousehold(hh)
    )
  );

  // React Router does not scroll to a fragment on its own, and the form sits
  // below the members card, so the dashboard's link would otherwise land on
  // the top of the page. Once, when the section exists.
  const householdLoaded = household !== undefined;
  useEffect(() => {
    if (!awayEntry || !householdLoaded) return;
    document.getElementById('sitter-links')?.scrollIntoView?.({ block: 'start' });
  }, [awayEntry, householdLoaded]);

  // "Generate invite link" is replaced by the link it made. The button that
  // had focus is gone, so focus fell to the top of the document and nothing
  // was announced: a keyboard or screen-reader user had made a link and had to
  // go looking for it (WCAG 2.4.3, 4.1.3). Focus now lands on the link field,
  // which reads its label and the link.
  const inviteLinkRef = useRef<HTMLInputElement>(null);
  const focusInviteLink = useRef(false);
  useEffect(() => {
    if (inviteLink && focusInviteLink.current) {
      focusInviteLink.current = false;
      inviteLinkRef.current?.focus();
    }
  }, [inviteLink]);

  const createInviteMutation = useMutation({
    mutationFn: () => householdService.createInvite(householdId!),
    onSuccess: (data) => {
      focusInviteLink.current = true;
      setInviteLink(data.url);
      setInviteLinkKind('link');
      setInvitesTurnedOff(false);
      setCopyError(false);
    },
  });

  const emailInviteMutation = useMutation({
    mutationFn: () =>
      householdService.emailInvite(
        householdId!,
        inviteEmailDraft.trim(),
        i18n.language.startsWith('es') ? 'es' : 'en'
      ),
    onSuccess: (data) => {
      setInviteLink(data.url);
      setInviteLinkKind('email');
      setInvitesTurnedOff(false);
      setInviteEmailStatus(data.status);
      setCopyError(false);
      if (data.status === 'accepted') setInviteEmailDraft('');
    },
  });

  // Every invite made so far stops working, so the one on screen is cleared
  // rather than left looking usable.
  const forgetShownInvite = () => {
    setInviteLink(null);
    setInviteEmailStatus(null);
    setCopyError(false);
  };

  const revokeInvitesMutation = useMutation({
    mutationFn: () => householdService.revokeInvites(householdId!),
    onSuccess: () => {
      forgetShownInvite();
      setInvitesTurnedOff(true);
    },
  });

  const removeMemberMutation = useMutation({
    mutationFn: (userId: string) => householdService.removeMember(householdId!, userId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['household', householdId] });
      setMemberToRemove(null);
      // Removing someone turns off the household's invites so far, the one
      // on screen included.
      forgetShownInvite();
    },
    // A refused or failed removal used to do nothing on screen. Close the
    // confirmation first: while the dialog is open the toast sits under its
    // backdrop, in the part of the page the dialog makes inert.
    onError: (err) => {
      setMemberToRemove(null);
      toast.error(getErrorMessage(err));
    },
  });

  const updateRoleMutation = useMutation({
    mutationFn: ({ userId, role }: { userId: string; role: 'admin' | 'member' }) =>
      householdService.updateMemberRole(householdId!, userId, role),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['household', householdId] });
    },
    // Same silence as removal: the role stayed as it was and nothing said why.
    onError: (err) => toast.error(getErrorMessage(err)),
  });

  const setLocationMutation = useMutation({
    mutationFn: (city: string | null) => climateService.setLocation(householdId!, city),
    onSuccess: () => {
      // ['household', householdId] is a prefix of the climate key, so this
      // refreshes both the household detail and the dashboard ClimateCard.
      queryClient.invalidateQueries({ queryKey: ['household', householdId] });
    },
  });
  const [locationDraft, setLocationDraft] = useState('');

  const { ask, dialog: confirmActionDialog } = useConfirmAction();
  const askToTurnOffInvites = () =>
    ask({
      title: t('household.revokeInvites.confirmTitle'),
      message: t('household.revokeInvites.confirmBody'),
      confirmLabel: t('household.revokeInvites.confirmAction'),
      action: () => revokeInvitesMutation.mutateAsync(),
    });
  const askToClearLocation = () =>
    ask({
      title: t('household.page.clearLocationConfirmTitle'),
      message: t('household.page.clearLocationConfirmBody'),
      confirmLabel: t('household.page.clearLocation'),
      action: () => setLocationMutation.mutateAsync(null),
    });

  const handleCopyInvite = async () => {
    if (inviteLink) {
      if (await shareLinkNatively({ url: inviteLink, dialogTitle: t('common.shareLink') })) return;
      setCopyError(false);
      try {
        await navigator.clipboard.writeText(inviteLink);
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
      } catch {
        setCopyError(true);
      }
    }
  };

  // Role of the ACTIVE household (not the stale Cognito-claim default role),
  // so a multi-household user sees the correct admin controls after a switch.
  const isAdmin = useIsHouseholdAdmin();
  const climateQuery = useQuery({
    queryKey: ['household', householdId, 'climate'],
    queryFn: () => climateService.getClimate(householdId!),
    enabled: isAdmin && Boolean(householdId),
    staleTime: 30 * 60 * 1000,
  });

  // Vacation windows (care handoff) — one query for all member rows.
  const { data: vacationWindows } = useVacationWindows(householdId);

  if (isLoading) return <HouseholdSkeleton />;

  if (error || !household) {
    return (
      <Alert variant="error">{error ? getErrorMessage(error) : t('household.page.notFound')}</Alert>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow={t('dashboard.eyebrow')}
        title={household.name}
        description={t('household.page.description')}
      />

      {/* How the care is actually split. Shown to every member, not just
          admins — the roster is shared, and so is the work. Skipped for a
          household of one, where a split is not a thing that exists yet. */}
      {householdId && household.members.length > 1 && (
        <CareLoadCard
          householdId={householdId}
          members={household.members}
          currentUserId={user?.id ?? null}
        />
      )}

      {/* Invite section */}
      {isAdmin && (
        <Card>
          <CardHeader
            title={t('household.page.inviteTitle')}
            description={t('household.page.inviteDescription')}
          />

          {/* At the member cap an invite can be sent but not accepted, so say
              so here, with the way forward, before anyone shares a link. */}
          <PlanCapPrompt cap="members" className="mb-4" />

          {/* Friendly nudge when the caller is the only member — the
              household-as-single-user state is the one we most want to
              get them out of, since the collaborative loop is the value. */}
          {household.members.length === 1 && !inviteLink && (
            <div className="mb-4 flex items-center gap-4 rounded-lg border border-primary-100 bg-primary-50 p-4">
              <EmptyMembers className="h-20 w-auto shrink-0" />
              <p className="text-sm text-primary-900">{t('household.page.onlyOneHere')}</p>
            </div>
          )}

          {/* Send it, rather than making the inviter find their own channel.
              The link below still appears either way — the email is the fast
              path, not the only one. */}
          <form
            className="mb-4 space-y-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (inviteEmailDraft.trim()) emailInviteMutation.mutate();
            }}
          >
            <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
              <Input
                id="invite-email"
                type="email"
                autoComplete="off"
                className="flex-1"
                label={t('household.inviteByEmailLabel')}
                placeholder={t('household.inviteByEmailPlaceholder')}
                helperText={t('household.inviteByEmailHint')}
                value={inviteEmailDraft}
                onChange={(e) => {
                  setInviteEmailDraft(e.target.value);
                  setInviteEmailStatus(null);
                }}
              />
              <Button
                type="submit"
                variant="secondary"
                disabled={!inviteEmailDraft.trim()}
                isLoading={emailInviteMutation.isPending}
                leftIcon={<EnvelopeIcon className="h-4 w-4" aria-hidden="true" />}
              >
                {t('household.inviteByEmailSend')}
              </Button>
            </div>
            {inviteEmailStatus === 'accepted' && (
              <Alert variant="success">{t('household.inviteByEmailSent')}</Alert>
            )}
            {inviteEmailStatus === 'recipient_cooldown' && (
              <Alert variant="info">{t('household.inviteByEmailCooldown')}</Alert>
            )}
            {(inviteEmailStatus === 'unavailable' ||
              inviteEmailStatus === 'identity_unavailable') && (
              <Alert variant="warning">{t('household.inviteByEmailUnavailable')}</Alert>
            )}
            {emailInviteMutation.isError && (
              <Alert variant="error">{getErrorMessage(emailInviteMutation.error)}</Alert>
            )}
          </form>

          {inviteLink ? (
            <div className="space-y-3">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                <input
                  ref={inviteLinkRef}
                  type="text"
                  readOnly
                  value={inviteLink}
                  className="input flex-1 bg-gray-50"
                  aria-label={t('household.share.inviteLinkLabel')}
                />
                <Button
                  variant="secondary"
                  onClick={handleCopyInvite}
                  leftIcon={
                    native ? (
                      <ArrowUpOnSquareIcon className="h-4 w-4" aria-hidden="true" />
                    ) : (
                      <ClipboardDocumentIcon className="h-4 w-4" aria-hidden="true" />
                    )
                  }
                >
                  {native
                    ? t('common.shareLink')
                    : copied
                      ? t('household.share.copied')
                      : t('household.share.copy')}
                </Button>
              </div>
              {/* The success said nothing to a screen reader: it was carried
                  only by the button's own label flipping to "Copied!", which
                  is not a live region and is not announced. The failure below
                  was already an alert. Rendered unconditionally so the region
                  exists before it has anything to say. */}
              <p className="text-sm text-primary-800" role="status">
                {copied ? t('household.share.copiedAnnouncement') : ''}
              </p>
              {copyError && (
                <p className="text-sm text-red-700" role="alert">
                  {t('household.share.copyFailed')}
                </p>
              )}
              <p className="text-xs text-gray-600">
                {inviteLinkKind === 'email'
                  ? t('household.inviteEmailLinkLimits')
                  : t('household.inviteLinkLimits')}
              </p>
            </div>
          ) : (
            <Button
              onClick={() =>
                createInviteMutation.mutate(undefined, {
                  // In the apps the share sheet opens by itself; the link and
                  // its Share button stay below it. Nothing on the website.
                  onSuccess: ({ url }) =>
                    void shareLinkNatively({ url, dialogTitle: t('common.shareLink') }),
                })
              }
              isLoading={createInviteMutation.isPending}
              leftIcon={<UserPlusIcon className="h-4 w-4" aria-hidden="true" />}
            >
              {t('household.page.generateInvite')}
            </Button>
          )}

          {createInviteMutation.isError && (
            <Alert variant="error" className="mt-4">
              {getErrorMessage(createInviteMutation.error)}
            </Alert>
          )}

          {/* Taking invites back. There is no list to choose from: a link is
              shown once, when it is made, so the control turns off every
              invite made so far (ADR 0047). */}
          <div className="mt-6 space-y-2 border-t border-gray-200 pt-4">
            <p className="text-xs text-gray-600">{t('household.revokeInvites.hint')}</p>
            <Button
              variant="secondary"
              size="sm"
              onClick={askToTurnOffInvites}
              isLoading={revokeInvitesMutation.isPending}
            >
              {t('household.revokeInvites.button')}
            </Button>
            {/* Rendered unconditionally so the live region exists before it
                has anything to say. */}
            <p className="text-sm text-primary-800" role="status">
              {invitesTurnedOff ? t('household.revokeInvites.done') : ''}
            </p>
            {revokeInvitesMutation.isError && (
              <Alert variant="error">{getErrorMessage(revokeInvitesMutation.error)}</Alert>
            )}
          </div>
        </Card>
      )}

      {/* Plant-sitter links — every member, not only admins (ADR 0015): the
          traveller is rarely the admin. A separate component so the
          create/copy/revoke state stays self-contained; it decides per link
          whether this member may revoke it. */}
      {/* `#sitter-links` is the jump target `TripSitterOffer` points a member
          at from the vacation form below (#480) — the moment they declare a
          trip is the moment to reach this form. Keep the id if this moves. */}
      {householdId && (
        <div id="sitter-links" className="scroll-mt-24 lg:scroll-mt-4">
          <SitterLinksCard
            householdId={householdId}
            members={household.members}
            showAwayOffer={awayEntry}
            timeZone={household.timezone}
          />
        </div>
      )}

      {/* Return recap — deliberately NOT admin-gated: the sitter looked after
          the whole household's plants, so every member can see what happened
          while they were away. */}
      <Card>
        <CardHeader
          title={t('awayRecap.title')}
          description={t('awayRecap.householdCardDescription')}
        />
        <Link to="/away-recap" className="text-primary-700 underline hover:text-primary-800">
          {t('awayRecap.householdCardLink')}
        </Link>
      </Card>
      {/* Auto-handoff (ADR 0018) — admin-only because it turns on a new class
          of email for everyone. Plan gating is read from the catalog inside. */}
      {isAdmin && householdId && (
        <AutoHandoffCard householdId={householdId} household={household} />
      )}

      {/* Caretaker seats — named, revocable helper identities with a
          proof-of-visit report. Admin-only, like sitter links. Plan gating is
          read from the catalog inside, exactly like AutoHandoffCard. */}
      {isAdmin && householdId && <CaretakerSeatsCard householdId={householdId} />}

      {/* Timezone — ADR 0025 phase 2. Admin-only for the same reason the
          location is: a zone belongs to the household, not to a member (members
          keep their own for quiet hours). It sits beside Location because the
          ADR says it should, and because they are the two settings that are
          about where the household is rather than what it does. Reads no due
          date and changes no answer; phase 4 is the cutover. */}
      {isAdmin && householdId && (
        <HouseholdTimeZoneCard householdId={householdId} household={household} />
      )}

      {/* Location — drives climate-aware care tips. Admin-only because the
          location is shared across the household. Non-admins still see what
          it's set to via the dashboard ClimateCard. */}
      {isAdmin && (
        <Card>
          <CardHeader
            title={t('plants.locationLabel')}
            description={t('household.page.locationDescription')}
          />
          {climateQuery.isLoading ? (
            <div className="flex items-center gap-2 text-sm text-gray-600" role="status">
              <LoadingSpinner size="sm" />
              {t('household.climateChecking')}
            </div>
          ) : climateQuery.isError || !climateQuery.data ? (
            <Alert variant="warning">{t('household.climateCheckFailed')}</Alert>
          ) : !climateQuery.data.configured ? (
            <div className="space-y-3">
              <Alert variant="info">{t('household.climateUnavailable')}</Alert>
              {household.location && (
                <>
                  <p className="text-sm">
                    {t('household.climateSavedLocation', {
                      city: household.location.city,
                    })}
                  </p>
                  <Button
                    variant="secondary"
                    onClick={askToClearLocation}
                    isLoading={setLocationMutation.isPending}
                  >
                    {t('household.clearSavedLocation')}
                  </Button>
                </>
              )}
            </div>
          ) : household.location ? (
            <div className="space-y-3">
              <p className="text-sm">
                <Trans
                  i18nKey="household.page.locationCurrent"
                  values={{ city: household.location.city }}
                  components={{ b: <span className="font-medium text-gray-900" /> }}
                />
              </p>
              <div className="flex gap-2">
                <Button
                  variant="secondary"
                  onClick={askToClearLocation}
                  isLoading={setLocationMutation.isPending}
                >
                  {t('household.page.clearLocation')}
                </Button>
              </div>
            </div>
          ) : (
            <form
              className="space-y-3"
              onSubmit={(e) => {
                e.preventDefault();
                if (locationDraft.trim().length === 0) return;
                setLocationMutation.mutate(locationDraft.trim());
              }}
            >
              <Input
                label={t('household.page.cityLabel')}
                placeholder={t('household.page.cityPlaceholder')}
                value={locationDraft}
                onChange={(e) => setLocationDraft(e.target.value)}
                helperText={t('household.page.cityHelper')}
              />
              <Button
                type="submit"
                isLoading={setLocationMutation.isPending}
                disabled={locationDraft.trim().length === 0}
              >
                {t('household.page.saveLocation')}
              </Button>
            </form>
          )}
          {setLocationMutation.isError && (
            <Alert variant="error" className="mt-3">
              {getErrorMessage(setLocationMutation.error)}
            </Alert>
          )}
        </Card>
      )}

      {/* Members list */}
      <Card padding="none">
        <div className="px-6 py-4 border-b border-primary-100/70">
          <h2 className="font-serif text-lg text-ink">
            {t('household.page.members')}
            <span className="ml-2 text-sm font-normal text-gray-600">
              ({household.members.length})
            </span>
          </h2>
        </div>

        <ul className="divide-y divide-primary-100/60">
          {household.members.map((member) => (
            <li key={member.userId} className="flex items-center justify-between gap-4 px-6 py-4">
              <div className="flex items-center gap-4">
                <div
                  className="flex h-10 w-10 items-center justify-center rounded-full bg-primary-100 text-primary-700 font-medium"
                  aria-hidden="true"
                >
                  {member.name.charAt(0).toUpperCase()}
                </div>
                <div>
                  <p className="text-sm font-medium text-gray-900">
                    {member.name}
                    {member.userId === user?.id && (
                      <span className="ml-2 text-gray-500">{t('household.page.you')}</span>
                    )}
                  </p>
                  {householdId && (
                    <MemberVacation
                      householdId={householdId}
                      member={member}
                      members={household.members}
                      canManage={isAdmin || member.userId === user?.id}
                      window={vacationWindows?.find((w) => w.userId === member.userId)}
                    />
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 sm:gap-3">
                <span
                  className={clsx(
                    'inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium',
                    member.role === 'admin'
                      ? 'bg-primary-100 text-primary-900'
                      : 'bg-parchment text-gray-700 ring-1 ring-primary-200/50'
                  )}
                >
                  {member.role === 'admin'
                    ? t('household.page.roleAdmin')
                    : t('household.page.roleMember')}
                </span>

                {/* A member whose address bounced silently stops receiving
                    every reminder and digest. Without this the household has
                    no way to find out — the failure looks exactly like health.
                    Says nothing about the address itself, or about which of a
                    bounce and a complaint stopped the mail. */}
                {member.emailStatus === 'undeliverable' && (
                  <span
                    className="inline-flex items-center rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-medium text-amber-900 ring-1 ring-amber-300/60"
                    title={t('household.memberEmailUndeliverableHint')}
                  >
                    {t('household.memberEmailUndeliverable')}
                  </span>
                )}

                {isAdmin && member.userId !== user?.id && (
                  <>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() =>
                        updateRoleMutation.mutate({
                          userId: member.userId,
                          role: member.role === 'admin' ? 'member' : 'admin',
                        })
                      }
                      disabled={updateRoleMutation.isPending}
                    >
                      {/* PROPOSED WORDING. The name was "Promote Sam to admin"
                          over a button that reads "Make admin", so someone
                          using voice control who says what they see ("click
                          Make admin") matched nothing (WCAG 2.5.3). The name
                          now starts with the visible words and adds whose
                          role it is. */}
                      {member.role === 'admin'
                        ? t('household.page.makeMember')
                        : t('household.page.makeAdmin')}
                      <span className="sr-only">, {member.name}</span>
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => setMemberToRemove(member.userId)}
                      aria-label={t('household.page.removeMemberAria', { name: member.name })}
                    >
                      <TrashIcon className="h-4 w-4 text-red-500" aria-hidden="true" />
                    </Button>
                  </>
                )}
              </div>
            </li>
          ))}
        </ul>
      </Card>

      {/* Household audit log (#675) — admin-only: who changed membership, the
          links and keys into the household, and the plan. The server refuses
          a member too; hiding it here is presentation, not the control. */}
      {isAdmin && householdId && <HouseholdAuditCard householdId={householdId} />}

      {/* Leaving (#686) — every member, admins included: the card itself
          explains when a leave would be refused (only member, only admin). */}
      {householdId && (
        <LeaveHouseholdCard
          householdId={householdId}
          householdName={household.name}
          members={household.members}
        />
      )}

      {/* Turn off invite links, and clear location */}
      {confirmActionDialog}

      {/* Remove member confirmation */}
      <ConfirmDialog
        isOpen={!!memberToRemove}
        onClose={() => setMemberToRemove(null)}
        onConfirm={() => memberToRemove && removeMemberMutation.mutate(memberToRemove)}
        title={t('household.page.removeMemberTitle')}
        message={t('household.page.removeMemberMessage')}
        confirmLabel={t('household.page.removeMemberConfirm')}
        isLoading={removeMemberMutation.isPending}
      />
    </div>
  );
}
