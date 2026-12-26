import { Check } from 'lucide-react';
import type { HiringPipelineStageKey } from '../../types/offersOnboarding';
import { getWorkflowStageIndex, WORKFLOW_STAGES } from '../../utils/offersOnboardingUtils';

interface WorkflowStepperProps {
  currentStage: HiringPipelineStageKey;
  compact?: boolean;
}

export function WorkflowStepper({ currentStage, compact = false }: WorkflowStepperProps) {
  const activeIdx = getWorkflowStageIndex(currentStage);

  if (compact) {
    return (
      <div className="flex items-center gap-1" title={`Stage ${activeIdx + 1} of ${WORKFLOW_STAGES.length}`}>
        {WORKFLOW_STAGES.map((stage, idx) => {
          const isCompleted = idx < activeIdx || (currentStage === 'joined' && idx === activeIdx);
          const isCurrent = idx === activeIdx && currentStage !== 'joined';
          return (
            <span
              key={stage.key}
              title={stage.label}
              className={`h-1.5 rounded-full transition-colors ${
                isCompleted
                  ? 'w-3 bg-emerald-600'
                  : isCurrent
                    ? 'w-4 bg-blue-600'
                    : 'w-2 bg-slate-200'
              }`}
            />
          );
        })}
      </div>
    );
  }

  return (
    <ol className="flex flex-wrap items-center gap-x-1 gap-y-1.5" aria-label="Offer and onboarding progress">
      {WORKFLOW_STAGES.map((stage, idx) => {
        const isCompleted = idx < activeIdx || (currentStage === 'joined' && idx === activeIdx);
        const isCurrent = idx === activeIdx && currentStage !== 'joined';
        return (
          <li key={stage.key} className="flex items-center shrink-0">
            <div className="flex items-center gap-1.5 px-2 py-1 rounded-md border text-[11px] font-medium whitespace-nowrap transition-colors border-transparent bg-transparent">
              <span
                className={`h-5 w-5 rounded-full inline-flex items-center justify-center text-[10px] font-semibold shrink-0 ${
                  isCompleted
                    ? 'bg-emerald-600 text-white'
                    : isCurrent
                      ? 'bg-blue-700 text-white'
                      : 'bg-slate-200 text-slate-600'
                }`}
              >
                {isCompleted ? <Check className="h-3 w-3" aria-hidden="true" /> : idx + 1}
              </span>
              <span
                className={
                  isCompleted
                    ? 'text-emerald-800'
                    : isCurrent
                      ? 'text-blue-800 font-semibold'
                      : 'text-slate-500'
                }
              >
                {stage.shortLabel}
              </span>
            </div>
            {idx < WORKFLOW_STAGES.length - 1 && (
              <span
                className={`h-px w-4 shrink-0 ${idx < activeIdx ? 'bg-emerald-400' : 'bg-slate-200'}`}
                aria-hidden="true"
              />
            )}
          </li>
        );
      })}
    </ol>
  );
}
