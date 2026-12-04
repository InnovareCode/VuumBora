import { memo } from 'react';
import type { RiskCaseStatus } from '../../api';
import { RISK_CASE_STATUS_LABEL } from '../../api';

const CLASS_BY_STATUS: Readonly<Record<RiskCaseStatus, string>> = {
  open: 'bg-warning/15 text-warning',
  in_review: 'bg-info/10 text-info',
  resolved: 'bg-success/10 text-success',
};

export const RiskStatusBadge = memo(function RiskStatusBadge({ status }: { readonly status: RiskCaseStatus }) {
  return <span className={`inline-flex w-fit items-center rounded-pill px-2.5 py-1 text-caption font-bold ${CLASS_BY_STATUS[status]}`}>{RISK_CASE_STATUS_LABEL[status]}</span>;
});
