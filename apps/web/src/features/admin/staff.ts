'use client';
import { STAFF_CAN, type PlatformPermission } from '@omniai/shared';
import { useWorkspace } from '@/features/shell/workspace';

/** Only decides what is shown. The API checks every call itself. */
export function useStaff() { const { me } = useWorkspace(); return (p: PlatformPermission) => STAFF_CAN[me.user.platformRole].includes(p); }
