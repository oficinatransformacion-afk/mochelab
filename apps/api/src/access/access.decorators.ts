import { SetMetadata } from "@nestjs/common";

export const REQUIRED_PROFILE_KEY = "mochelab.requiredProfile";

export const AdminOnly = () => SetMetadata(REQUIRED_PROFILE_KEY, "ADMIN");
export const SystemOnly = () => SetMetadata(REQUIRED_PROFILE_KEY, "SYSTEM");
export const AllowProfiles = (...profiles: ("COLABORADOR" | "FACILITADOR" | "ADMIN" | "SYSTEM")[]) =>
  SetMetadata(REQUIRED_PROFILE_KEY, profiles);

export const SIGNED_SESSION_KEY = "mochelab.signedSession";
export const RequireSignedSession = () => SetMetadata(SIGNED_SESSION_KEY, true);

export const REQUIRED_PERMISSION_KEY = "mochelab.requiredPermission";
export type PermissionAction = "view" | "create" | "edit" | "delete";
export const RequirePermission = (moduleCode:string,action:PermissionAction) =>
  SetMetadata(REQUIRED_PERMISSION_KEY,{moduleCode,action});
