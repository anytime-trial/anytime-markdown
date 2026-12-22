export { matchCommitsToMessages, type MessageCommitMatch } from './BackfillMessageCommits';
export {
  assembleInstructionRecord,
  foldInstructionDeliverables,
  type AssembleInstructionRecordInput,
} from './AssembleInstructionRecord';
export { detectBoundaryDrift, targetKey as boundaryDriftTargetKey } from './DetectBoundaryDrift';
export {
  checkArchitecturalAlignment,
  type AlignmentDeps,
  type AlignmentFinding,
  type AlignmentReport,
  type AlignmentStatus,
} from './CheckArchitecturalAlignment';
