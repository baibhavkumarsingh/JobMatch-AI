import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MatchingTestSection } from '../../src/components/matching/MatchingTestSection';
import * as repo from '../../src/storage/resume-repository';
import { buildJuniorCandidateBundle } from '../fixtures/matching-fixtures';

describe('MatchingTestSection UI', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('loads stored profile, runs sample junior & senior matches, and shows insufficient data warnings', async () => {
    const bundle = buildJuniorCandidateBundle();
    vi.spyOn(repo, 'loadSavedProfileBundle').mockResolvedValue(bundle);

    render(<MatchingTestSection />);

    await waitFor(() => {
      expect(screen.getByText('Ananya Verma')).toBeInTheDocument();
    });

    // 1. Sample Junior Backend -> Strong Match & Eligible
    fireEvent.click(screen.getByRole('button', { name: 'Load Sample: Junior Backend' }));
    fireEvent.click(screen.getByRole('button', { name: 'Run Match Evaluation' }));

    expect(screen.getByTestId('eligibility-status')).toHaveTextContent('Eligible');
    expect(screen.getByTestId('result-category')).toHaveTextContent('Strong Match');
    expect(screen.getByTestId('technical-score').textContent).toMatch(/%$/);

    // 2. Sample Senior (5+ yrs) -> Not Eligible
    fireEvent.click(screen.getByRole('button', { name: 'Load Sample: Senior (5+ yrs)' }));
    fireEvent.click(screen.getByRole('button', { name: 'Run Match Evaluation' }));

    expect(screen.getByTestId('eligibility-status')).toHaveTextContent('Not Eligible');
    expect(screen.getByTestId('result-category')).toHaveTextContent('Not Eligible / Poor Match');

    // 3. Insufficient data JD
    fireEvent.change(screen.getByLabelText('Required Skills (comma-separated)'), {
      target: { value: '' },
    });
    fireEvent.change(screen.getByLabelText('Preferred Skills (comma-separated)'), {
      target: { value: '' },
    });
    fireEvent.change(screen.getByLabelText('Responsibilities / Technical Context'), {
      target: { value: '' },
    });
    fireEvent.change(screen.getByLabelText('Or Paste Raw Job Description Text (Optional)'), {
      target: { value: 'Looking for great teammates.' },
    });

    fireEvent.click(screen.getByRole('button', { name: 'Run Match Evaluation' }));
    expect(screen.getByTestId('technical-score')).toHaveTextContent('Insufficient Data');
    expect(screen.getByTestId('result-category')).toHaveTextContent('Insufficient Data');
  });
});
