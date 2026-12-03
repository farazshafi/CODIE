export type ClassroomMediaPermissions = { microphone: boolean; camera: boolean; screenShare: boolean };
export type ClassroomMediaSource = keyof ClassroomMediaPermissions;

// Older memberships predate individual controls and start with the new defaults.
export function classroomMediaPermissions(member?: { mediaPermissions?: Partial<ClassroomMediaPermissions> } | null): ClassroomMediaPermissions {
  return {
    microphone: member?.mediaPermissions?.microphone !== false,
    camera: member?.mediaPermissions?.camera !== false,
    screenShare: member?.mediaPermissions?.screenShare !== false,
  };
}
