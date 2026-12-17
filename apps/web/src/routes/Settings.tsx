import { PageHeading } from "../components/PageHeading";
import { AccountSettings } from "../settings/AccountSettings";
import { DisplaySettings } from "../settings/DisplaySettings";
import { HouseholdSettings } from "../settings/HouseholdSettings";

export function Settings() {
  return (
    <>
      <PageHeading className="page-h">Settings</PageHeading>
      <DisplaySettings />
      <HouseholdSettings />
      <AccountSettings />
    </>
  );
}
