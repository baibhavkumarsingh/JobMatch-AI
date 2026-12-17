import { useEffect, useState } from 'react';
import type {
  CandidatePreferencesRecord,
  PreferredWorkArrangement,
} from '../../core/matching/types/matching';

function parseCommaList(raw: string): string[] {
  return raw
    .split(/[\n,]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

interface PreferencesSectionProps {
  preferences: CandidatePreferencesRecord | null;
  onSavePreferences: (
    next: Omit<CandidatePreferencesRecord, 'id' | 'updatedAt'>,
  ) => Promise<void>;
  onClearPreferences: () => Promise<void>;
}

const ARRANGEMENT_OPTIONS: readonly PreferredWorkArrangement[] = [
  'remote',
  'hybrid',
  'onsite',
  'flexible',
];

const EMPLOYMENT_OPTIONS: ReadonlyArray<'full-time' | 'internship' | 'contract' | 'part-time'> = [
  'full-time',
  'internship',
  'contract',
  'part-time',
];

export function PreferencesSection({
  preferences,
  onSavePreferences,
  onClearPreferences,
}: PreferencesSectionProps) {
  const [countriesRaw, setCountriesRaw] = useState('');
  const [citiesRaw, setCitiesRaw] = useState('');
  const [arrangements, setArrangements] = useState<PreferredWorkArrangement[]>([]);
  const [empTypes, setEmpTypes] = useState<
    Array<'full-time' | 'internship' | 'contract' | 'part-time'>
  >([]);
  const [departmentsRaw, setDepartmentsRaw] = useState('');
  const [preferredSkillsRaw, setPreferredSkillsRaw] = useState('');
  const [avoidedSkillsRaw, setAvoidedSkillsRaw] = useState('');
  const [expMinRaw, setExpMinRaw] = useState('');
  const [expMaxRaw, setExpMaxRaw] = useState('');
  const [compMinRaw, setCompMinRaw] = useState('');
  const [compCurrencyRaw, setCompCurrencyRaw] = useState('');
  const [feedback, setFeedback] = useState<string | null>(null);

  useEffect(() => {
    setCountriesRaw(preferences?.preferredCountries.join(', ') ?? '');
    setCitiesRaw(preferences?.preferredCitiesOrRegions.join(', ') ?? '');
    setArrangements(preferences?.workArrangements ?? []);
    setEmpTypes(preferences?.employmentTypes ?? []);
    setDepartmentsRaw(preferences?.preferredDepartmentsOrCategories.join(', ') ?? '');
    setPreferredSkillsRaw(preferences?.preferredSkills.join(', ') ?? '');
    setAvoidedSkillsRaw(preferences?.avoidedSkills.join(', ') ?? '');
    setExpMinRaw(
      preferences?.preferredExperienceMinYears !== null &&
        preferences?.preferredExperienceMinYears !== undefined
        ? String(preferences.preferredExperienceMinYears)
        : '',
    );
    setExpMaxRaw(
      preferences?.preferredExperienceMaxYears !== null &&
        preferences?.preferredExperienceMaxYears !== undefined
        ? String(preferences.preferredExperienceMaxYears)
        : '',
    );
    setCompMinRaw(
      preferences?.minimumCompensation !== null &&
        preferences?.minimumCompensation !== undefined
        ? String(preferences.minimumCompensation)
        : '',
    );
    setCompCurrencyRaw(preferences?.compensationCurrency ?? '');
  }, [preferences]);

  const toggleArrangement = (val: PreferredWorkArrangement) => {
    setArrangements((prev) =>
      prev.includes(val) ? prev.filter((item) => item !== val) : [...prev, val],
    );
  };

  const toggleEmployment = (
    val: 'full-time' | 'internship' | 'contract' | 'part-time',
  ) => {
    setEmpTypes((prev) =>
      prev.includes(val) ? prev.filter((item) => item !== val) : [...prev, val],
    );
  };

  const handleSave = async () => {
    setFeedback(null);
    const minExp = expMinRaw.trim() ? Number(expMinRaw) : null;
    const maxExp = expMaxRaw.trim() ? Number(expMaxRaw) : null;
    const minComp = compMinRaw.trim() ? Number(compMinRaw) : null;

    await onSavePreferences({
      preferredCountries: parseCommaList(countriesRaw),
      preferredCitiesOrRegions: parseCommaList(citiesRaw),
      workArrangements: arrangements,
      employmentTypes: empTypes,
      preferredDepartmentsOrCategories: parseCommaList(departmentsRaw),
      preferredSkills: parseCommaList(preferredSkillsRaw),
      avoidedSkills: parseCommaList(avoidedSkillsRaw),
      preferredExperienceMinYears: minExp !== null && Number.isFinite(minExp) ? minExp : null,
      preferredExperienceMaxYears: maxExp !== null && Number.isFinite(maxExp) ? maxExp : null,
      minimumCompensation: minComp !== null && Number.isFinite(minComp) ? minComp : null,
      compensationCurrency: compCurrencyRaw.trim() ? compCurrencyRaw.trim().toUpperCase() : null,
    });
    setFeedback('Candidate preferences saved locally. Stale evaluations can now be recalculated.');
  };

  const handleClear = async () => {
    setFeedback(null);
    await onClearPreferences();
    setFeedback('Candidate preferences cleared.');
  };

  return (
    <section
      className="resume-card"
      aria-label="Candidate Preferences"
      data-testid="preferences-section"
    >
      <div>
        <h2 className="section-title">Candidate Preferences (Optional)</h2>
        <p className="section-subtitle">
          All preferences are optional and evaluated separately from Technical Match and mandatory
          Eligibility. Unknown job fields stay unknown and are never counted as matches or
          mismatches.
        </p>
      </div>

      <div className="two-col-inputs">
        <div className="field-group">
          <label className="field-label" htmlFor="pref-countries">
            Preferred Countries
          </label>
          <input
            id="pref-countries"
            type="text"
            placeholder="India, Germany, United States"
            value={countriesRaw}
            onChange={(e) => setCountriesRaw(e.target.value)}
          />
        </div>

        <div className="field-group">
          <label className="field-label" htmlFor="pref-cities">
            Preferred Cities / Regions
          </label>
          <input
            id="pref-cities"
            type="text"
            placeholder="Bengaluru, Hyderabad, Berlin"
            value={citiesRaw}
            onChange={(e) => setCitiesRaw(e.target.value)}
          />
        </div>

        <div className="field-group">
          <label className="field-label" htmlFor="pref-departments">
            Preferred Categories / Departments
          </label>
          <input
            id="pref-departments"
            type="text"
            placeholder="Backend, Platform, Data Engineering"
            value={departmentsRaw}
            onChange={(e) => setDepartmentsRaw(e.target.value)}
          />
        </div>

        <div className="field-group">
          <label className="field-label" htmlFor="pref-skills">
            Preferred Technical Skills
          </label>
          <input
            id="pref-skills"
            type="text"
            placeholder="Python, FastAPI, PostgreSQL"
            value={preferredSkillsRaw}
            onChange={(e) => setPreferredSkillsRaw(e.target.value)}
          />
        </div>

        <div className="field-group">
          <label className="field-label" htmlFor="pref-avoid-skills">
            Skills to Avoid
          </label>
          <input
            id="pref-avoid-skills"
            type="text"
            placeholder="PHP, COBOL, Salesforce"
            value={avoidedSkillsRaw}
            onChange={(e) => setAvoidedSkillsRaw(e.target.value)}
          />
        </div>

        <div className="field-group">
          <label className="field-label" htmlFor="pref-exp-min">
            Preferred Min Experience (Years)
          </label>
          <input
            id="pref-exp-min"
            type="number"
            min={0}
            step={0.5}
            placeholder="0"
            value={expMinRaw}
            onChange={(e) => setExpMinRaw(e.target.value)}
          />
        </div>

        <div className="field-group">
          <label className="field-label" htmlFor="pref-exp-max">
            Preferred Max Experience (Years)
          </label>
          <input
            id="pref-exp-max"
            type="number"
            min={0}
            step={0.5}
            placeholder="2"
            value={expMaxRaw}
            onChange={(e) => setExpMaxRaw(e.target.value)}
          />
        </div>

        <div className="field-group">
          <label className="field-label" htmlFor="pref-comp-min">
            Minimum Compensation (Annual)
          </label>
          <input
            id="pref-comp-min"
            type="number"
            min={0}
            placeholder="e.g. 90000"
            value={compMinRaw}
            onChange={(e) => setCompMinRaw(e.target.value)}
          />
        </div>

        <div className="field-group">
          <label className="field-label" htmlFor="pref-comp-currency">
            Compensation Currency (Optional)
          </label>
          <input
            id="pref-comp-currency"
            type="text"
            placeholder="USD / INR / EUR"
            value={compCurrencyRaw}
            onChange={(e) => setCompCurrencyRaw(e.target.value)}
          />
        </div>
      </div>

      <div className="sub-card">
        <strong className="subsection-title">Preferred Work Arrangement</strong>
        <div className="dropzone-actions">
          {ARRANGEMENT_OPTIONS.map((arr) => (
            <label key={arr} className="muted-inline">
              <input
                type="checkbox"
                checked={arrangements.includes(arr)}
                onChange={() => toggleArrangement(arr)}
              />{' '}
              {arr}
            </label>
          ))}
        </div>

        <strong className="subsection-title">Preferred Employment Types</strong>
        <div className="dropzone-actions">
          {EMPLOYMENT_OPTIONS.map((emp) => (
            <label key={emp} className="muted-inline">
              <input
                type="checkbox"
                checked={empTypes.includes(emp)}
                onChange={() => toggleEmployment(emp)}
              />{' '}
              {emp}
            </label>
          ))}
        </div>
      </div>

      <div className="dropzone-actions">
        <button type="button" className="primary-button" onClick={() => void handleSave()}>
          Save Preferences
        </button>
        <button type="button" className="mini-button" onClick={() => void handleClear()}>
          Clear Preferences
        </button>
      </div>

      {feedback && (
        <div className="banner banner-ok" role="note" data-testid="preferences-feedback">
          {feedback}
        </div>
      )}
    </section>
  );
}
