import type {
  AcademicScoreValue,
  CandidateProfileFields,
  ExperienceDurationValue,
  ExperienceEntry,
  ExtractedField,
  FieldProvenance,
} from '../../core/types/resume';
import { createRequestId } from '../../core/messaging/validator';

interface ProfileEditorSectionProps {
  fields: CandidateProfileFields;
  onChange: (nextFields: CandidateProfileFields) => void;
}

function editedProvenance(prev: FieldProvenance): FieldProvenance {
  return {
    ...prev,
    reviewStatus: 'user_edited',
    confidence: 'high',
    location: prev.location ?? 'Manual Edit',
  };
}

function verifiedProvenance(prev: FieldProvenance): FieldProvenance {
  return {
    ...prev,
    reviewStatus: 'user_verified',
  };
}

function FieldHeader({
  label,
  field,
  onVerify,
}: {
  label: string;
  field: ExtractedField<unknown>;
  onVerify: () => void;
}) {
  return (
    <div className="field-top-row">
      <span className="field-label">{label}</span>
      <div className="field-pills">
        <span className={`pill ${field.status === 'found' ? 'pill-found' : 'pill-unknown'}`}>
          {field.status === 'found' ? 'Found' : 'Unknown'}
        </span>
        <span className="pill pill-review">{field.provenance.reviewStatus.replace('_', ' ')}</span>
        {field.status === 'found' && field.provenance.reviewStatus !== 'user_verified' && (
          <button type="button" className="mini-button" onClick={onVerify}>
            Verify
          </button>
        )}
      </div>
    </div>
  );
}

function ProvenanceMeta({ provenance }: { provenance: FieldProvenance }) {
  if (!provenance.excerpt && !provenance.location && !provenance.pageNumber) {
    return null;
  }
  return (
    <div className="provenance-box">
      <div className="provenance-meta">
        {provenance.location && <span>{provenance.location}</span>}
        {provenance.pageNumber !== null && <span>Page {provenance.pageNumber}</span>}
      </div>
      {provenance.excerpt && <p className="provenance-excerpt">“{provenance.excerpt}”</p>}
    </div>
  );
}

function splitCsv(text: string): string[] {
  return text
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

export function ProfileEditorSection({ fields, onChange }: ProfileEditorSectionProps) {
  const updateTextField = (
    key: 'name' | 'country' | 'degree' | 'branchOrSpecialization' | 'university',
    rawValue: string,
  ) => {
    const trimmed = rawValue.trim();
    const prev = fields[key];
    onChange({
      ...fields,
      [key]: {
        status: trimmed ? 'found' : 'unknown',
        value: trimmed || null,
        provenance: editedProvenance(prev.provenance),
      },
    });
  };

  const updateListField = (
    key:
      | 'programmingLanguages'
      | 'frameworks'
      | 'libraries'
      | 'databases'
      | 'developmentTools'
      | 'cloudTechnologies'
      | 'technicalSkills'
      | 'certifications'
      | 'achievements',
    rawCsv: string,
  ) => {
    const items = splitCsv(rawCsv);
    const prev = fields[key];
    onChange({
      ...fields,
      [key]: {
        status: items.length > 0 ? 'found' : 'unknown',
        value: items.length > 0 ? items : null,
        provenance: editedProvenance(prev.provenance),
      },
    });
  };

  const verifyField = <K extends keyof CandidateProfileFields>(key: K) => {
    const prev = fields[key];
    onChange({
      ...fields,
      [key]: {
        ...prev,
        provenance: verifiedProvenance(prev.provenance),
      },
    });
  };

  const updateGraduationYear = (raw: string) => {
    const parsed = Number(raw.trim());
    const valid = Number.isInteger(parsed) && parsed >= 1980 && parsed <= 2040;
    onChange({
      ...fields,
      graduationYear: {
        status: raw.trim() && valid ? 'found' : 'unknown',
        value: raw.trim() && valid ? parsed : null,
        provenance: editedProvenance(fields.graduationYear.provenance),
      },
    });
  };

  const updateAcademicScore = (raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed) {
      onChange({
        ...fields,
        cgpaOrPercentage: {
          status: 'unknown',
          value: null,
          provenance: editedProvenance(fields.cgpaOrPercentage.provenance),
        },
      });
      return;
    }
    const numMatch = trimmed.match(/\d+(?:\.\d+)?/);
    const numericValue = numMatch ? Number(numMatch[0]) : 0;
    const scale: AcademicScoreValue['scale'] = trimmed.includes('%')
      ? 'percentage'
      : numericValue <= 4
        ? 'cgpa4'
        : numericValue <= 10
          ? 'cgpa10'
          : 'unknown';
    onChange({
      ...fields,
      cgpaOrPercentage: {
        status: 'found',
        value: { raw: trimmed, numericValue, scale },
        provenance: editedProvenance(fields.cgpaOrPercentage.provenance),
      },
    });
  };

  const updateExperienceMonths = (rawMonths: string) => {
    const trimmed = rawMonths.trim();
    if (!trimmed) {
      onChange({
        ...fields,
        totalProfessionalExperience: {
          status: 'unknown',
          value: null,
          provenance: editedProvenance(fields.totalProfessionalExperience.provenance),
        },
      });
      return;
    }
    const months = Math.max(0, Math.round(Number(trimmed) || 0));
    const val: ExperienceDurationValue = {
      months,
      formatted: `${months} month${months === 1 ? '' : 's'}`,
      excludesInternships: true,
    };
    onChange({
      ...fields,
      totalProfessionalExperience: {
        status: 'found',
        value: val,
        provenance: editedProvenance(fields.totalProfessionalExperience.provenance),
      },
    });
  };

  const updateFresherStatus = (value: string) => {
    const statusValue = value === 'fresher' || value === 'experienced' ? value : null;
    onChange({
      ...fields,
      fresherOrExperiencedStatus: {
        status: statusValue ? 'found' : 'unknown',
        value: statusValue,
        provenance: editedProvenance(fields.fresherOrExperiencedStatus.provenance),
      },
    });
  };

  const projectDescriptions = fields.projectDescriptions.value ?? [];
  const projectTechs = fields.projectTechnologies.value ?? [];

  const updateProjectItem = (
    projectId: string,
    patch: { title?: string; description?: string; technologiesCsv?: string },
  ) => {
    const nextTitles = (fields.projects.value ?? []).map((p) =>
      p.id === projectId && patch.title !== undefined ? { ...p, title: patch.title } : p,
    );
    const nextDescriptions = projectDescriptions.map((d) =>
      d.projectId === projectId
        ? {
            ...d,
            ...(patch.title !== undefined ? { title: patch.title } : {}),
            ...(patch.description !== undefined ? { description: patch.description } : {}),
          }
        : d,
    );
    const nextTechs = projectTechs.map((t) =>
      t.projectId === projectId
        ? {
            ...t,
            ...(patch.title !== undefined ? { title: patch.title } : {}),
            ...(patch.technologiesCsv !== undefined
              ? { technologies: splitCsv(patch.technologiesCsv) }
              : {}),
          }
        : t,
    );

    onChange({
      ...fields,
      projects: {
        status: nextTitles.length > 0 ? 'found' : 'unknown',
        value: nextTitles.length > 0 ? nextTitles : null,
        provenance: editedProvenance(fields.projects.provenance),
      },
      projectDescriptions: {
        status: nextDescriptions.length > 0 ? 'found' : 'unknown',
        value: nextDescriptions.length > 0 ? nextDescriptions : null,
        provenance: editedProvenance(fields.projectDescriptions.provenance),
      },
      projectTechnologies: {
        status: nextTechs.length > 0 ? 'found' : 'unknown',
        value: nextTechs.length > 0 ? nextTechs : null,
        provenance: editedProvenance(fields.projectTechnologies.provenance),
      },
    });
  };

  const addProject = () => {
    const id = `proj_${createRequestId().slice(0, 8)}`;
    const nextTitles = [...(fields.projects.value ?? []), { id, title: 'New Project' }];
    const nextDescriptions = [
      ...projectDescriptions,
      {
        projectId: id,
        title: 'New Project',
        description: '',
        pageNumber: null,
        excerpt: 'Added manually',
      },
    ];
    const nextTechs = [...projectTechs, { projectId: id, title: 'New Project', technologies: [] }];

    onChange({
      ...fields,
      projects: {
        status: 'found',
        value: nextTitles,
        provenance: editedProvenance(fields.projects.provenance),
      },
      projectDescriptions: {
        status: 'found',
        value: nextDescriptions,
        provenance: editedProvenance(fields.projectDescriptions.provenance),
      },
      projectTechnologies: {
        status: 'found',
        value: nextTechs,
        provenance: editedProvenance(fields.projectTechnologies.provenance),
      },
    });
  };

  const removeProject = (projectId: string) => {
    const nextTitles = (fields.projects.value ?? []).filter((p) => p.id !== projectId);
    const nextDescriptions = projectDescriptions.filter((d) => d.projectId !== projectId);
    const nextTechs = projectTechs.filter((t) => t.projectId !== projectId);

    onChange({
      ...fields,
      projects: {
        status: nextTitles.length > 0 ? 'found' : 'unknown',
        value: nextTitles.length > 0 ? nextTitles : null,
        provenance: editedProvenance(fields.projects.provenance),
      },
      projectDescriptions: {
        status: nextDescriptions.length > 0 ? 'found' : 'unknown',
        value: nextDescriptions.length > 0 ? nextDescriptions : null,
        provenance: editedProvenance(fields.projectDescriptions.provenance),
      },
      projectTechnologies: {
        status: nextTechs.length > 0 ? 'found' : 'unknown',
        value: nextTechs.length > 0 ? nextTechs : null,
        provenance: editedProvenance(fields.projectTechnologies.provenance),
      },
    });
  };

  const updateExperienceList = (
    key: 'internshipExperience' | 'professionalExperience',
    nextList: ExperienceEntry[],
  ) => {
    onChange({
      ...fields,
      [key]: {
        status: nextList.length > 0 ? 'found' : 'unknown',
        value: nextList.length > 0 ? nextList : null,
        provenance: editedProvenance(fields[key].provenance),
      },
    });
  };

  const renderExperienceBlock = (
    title: string,
    key: 'internshipExperience' | 'professionalExperience',
  ) => {
    const list = fields[key].value ?? [];
    return (
      <div className="field-group">
        <div className="field-top-row">
          <span className="field-label">{title}</span>
          <div className="field-pills">
            <span className={`pill ${list.length > 0 ? 'pill-found' : 'pill-unknown'}`}>
              {list.length > 0 ? `${list.length} Found` : 'Unknown'}
            </span>
            <button
              type="button"
              className="mini-button"
              onClick={() =>
                updateExperienceList(key, [
                  ...list,
                  {
                    id: `${key === 'internshipExperience' ? 'intern' : 'exp'}_${createRequestId().slice(0, 8)}`,
                    role: '',
                    organization: '',
                    durationText: '',
                    months: null,
                    bullets: [],
                    technologies: [],
                    pageNumber: null,
                    excerpt: 'Added manually',
                  },
                ])
              }
            >
              + Add
            </button>
          </div>
        </div>
        {list.map((item, idx) => (
          <div key={item.id} className="sub-card">
            <div className="sub-card-grid">
              <input
                type="text"
                aria-label={`${title} ${idx + 1} role`}
                placeholder="Role"
                value={item.role}
                onChange={(e) => {
                  const updated = list.map((x) =>
                    x.id === item.id ? { ...x, role: e.target.value } : x,
                  );
                  updateExperienceList(key, updated);
                }}
              />
              <input
                type="text"
                aria-label={`${title} ${idx + 1} organization`}
                placeholder="Organization"
                value={item.organization}
                onChange={(e) => {
                  const updated = list.map((x) =>
                    x.id === item.id ? { ...x, organization: e.target.value } : x,
                  );
                  updateExperienceList(key, updated);
                }}
              />
              <input
                type="text"
                aria-label={`${title} ${idx + 1} duration`}
                placeholder="Duration (e.g. 2 months)"
                value={item.durationText}
                onChange={(e) => {
                  const updated = list.map((x) =>
                    x.id === item.id ? { ...x, durationText: e.target.value } : x,
                  );
                  updateExperienceList(key, updated);
                }}
              />
            </div>
            <button
              type="button"
              className="danger-link-button"
              onClick={() =>
                updateExperienceList(
                  key,
                  list.filter((x) => x.id !== item.id),
                )
              }
            >
              Remove entry
            </button>
          </div>
        ))}
      </div>
    );
  };

  return (
    <div className="profile-sections">
      <section className="resume-card">
        <h3 className="subsection-title">1. Personal & Location</h3>
        <div className="field-group">
          <FieldHeader label="Full Name" field={fields.name} onVerify={() => verifyField('name')} />
          <input
            type="text"
            aria-label="Full Name"
            placeholder="Unknown — enter name if missing"
            value={fields.name.value ?? ''}
            onChange={(e) => updateTextField('name', e.target.value)}
          />
          <ProvenanceMeta provenance={fields.name.provenance} />
        </div>

        <div className="field-group">
          <FieldHeader
            label="Country"
            field={fields.country}
            onVerify={() => verifyField('country')}
          />
          <input
            type="text"
            aria-label="Country"
            placeholder="Unknown"
            value={fields.country.value ?? ''}
            onChange={(e) => updateTextField('country', e.target.value)}
          />
          <ProvenanceMeta provenance={fields.country.provenance} />
        </div>
      </section>

      <section className="resume-card">
        <h3 className="subsection-title">2. Education & Qualifications</h3>
        <div className="field-group">
          <FieldHeader
            label="Degree"
            field={fields.degree}
            onVerify={() => verifyField('degree')}
          />
          <input
            type="text"
            aria-label="Degree"
            placeholder="Unknown"
            value={fields.degree.value ?? ''}
            onChange={(e) => updateTextField('degree', e.target.value)}
          />
          <ProvenanceMeta provenance={fields.degree.provenance} />
        </div>

        <div className="field-group">
          <FieldHeader
            label="Branch / Specialization"
            field={fields.branchOrSpecialization}
            onVerify={() => verifyField('branchOrSpecialization')}
          />
          <input
            type="text"
            aria-label="Branch or Specialization"
            placeholder="Unknown"
            value={fields.branchOrSpecialization.value ?? ''}
            onChange={(e) => updateTextField('branchOrSpecialization', e.target.value)}
          />
          <ProvenanceMeta provenance={fields.branchOrSpecialization.provenance} />
        </div>

        <div className="field-group">
          <FieldHeader
            label="University / Institution"
            field={fields.university}
            onVerify={() => verifyField('university')}
          />
          <input
            type="text"
            aria-label="University"
            placeholder="Unknown"
            value={fields.university.value ?? ''}
            onChange={(e) => updateTextField('university', e.target.value)}
          />
          <ProvenanceMeta provenance={fields.university.provenance} />
        </div>

        <div className="two-col-inputs">
          <div className="field-group">
            <FieldHeader
              label="Graduation Year"
              field={fields.graduationYear}
              onVerify={() => verifyField('graduationYear')}
            />
            <input
              type="text"
              aria-label="Graduation Year"
              placeholder="Unknown (e.g. 2026)"
              value={fields.graduationYear.value !== null ? String(fields.graduationYear.value) : ''}
              onChange={(e) => updateGraduationYear(e.target.value)}
            />
          </div>

          <div className="field-group">
            <FieldHeader
              label="CGPA / Percentage"
              field={fields.cgpaOrPercentage}
              onVerify={() => verifyField('cgpaOrPercentage')}
            />
            <input
              type="text"
              aria-label="CGPA or Percentage"
              placeholder="Unknown (e.g. 8.5/10)"
              value={fields.cgpaOrPercentage.value?.raw ?? ''}
              onChange={(e) => updateAcademicScore(e.target.value)}
            />
          </div>
        </div>
      </section>

      <section className="resume-card">
        <h3 className="subsection-title">3. Experience & Career Stage</h3>
        <div className="two-col-inputs">
          <div className="field-group">
            <FieldHeader
              label="Career Status"
              field={fields.fresherOrExperiencedStatus}
              onVerify={() => verifyField('fresherOrExperiencedStatus')}
            />
            <select
              aria-label="Career Status"
              value={fields.fresherOrExperiencedStatus.value ?? ''}
              onChange={(e) => updateFresherStatus(e.target.value)}
            >
              <option value="">Unknown</option>
              <option value="fresher">Fresher</option>
              <option value="experienced">Experienced</option>
            </select>
          </div>

          <div className="field-group">
            <FieldHeader
              label="Full-Time Experience (Months)"
              field={fields.totalProfessionalExperience}
              onVerify={() => verifyField('totalProfessionalExperience')}
            />
            <input
              type="number"
              min={0}
              aria-label="Full-Time Experience Months"
              placeholder="Unknown"
              value={
                fields.totalProfessionalExperience.value !== null
                  ? String(fields.totalProfessionalExperience.value.months)
                  : ''
              }
              onChange={(e) => updateExperienceMonths(e.target.value)}
            />
          </div>
        </div>

        {renderExperienceBlock('Internship Experience', 'internshipExperience')}
        {renderExperienceBlock('Professional Experience', 'professionalExperience')}
      </section>

      <section className="resume-card">
        <div className="field-top-row">
          <h3 className="subsection-title">4. Projects</h3>
          <button type="button" className="mini-button" onClick={addProject}>
            + Add Project
          </button>
        </div>

        {(fields.projects.value ?? []).length === 0 ? (
          <p className="muted-note">No projects extracted (status: Unknown).</p>
        ) : (
          (fields.projects.value ?? []).map((proj) => {
            const desc = projectDescriptions.find((d) => d.projectId === proj.id);
            const techs = projectTechs.find((t) => t.projectId === proj.id);
            return (
              <div key={proj.id} className="sub-card">
                <input
                  type="text"
                  aria-label={`Project title ${proj.title}`}
                  value={proj.title}
                  placeholder="Project title"
                  onChange={(e) => updateProjectItem(proj.id, { title: e.target.value })}
                />
                <textarea
                  rows={2}
                  aria-label={`Project description ${proj.title}`}
                  value={desc?.description ?? ''}
                  placeholder="Project description"
                  onChange={(e) => updateProjectItem(proj.id, { description: e.target.value })}
                />
                <input
                  type="text"
                  aria-label={`Project technologies ${proj.title}`}
                  value={(techs?.technologies ?? []).join(', ')}
                  placeholder="Technologies (comma-separated)"
                  onChange={(e) => updateProjectItem(proj.id, { technologiesCsv: e.target.value })}
                />
                <button
                  type="button"
                  className="danger-link-button"
                  onClick={() => removeProject(proj.id)}
                >
                  Remove project
                </button>
              </div>
            );
          })
        )}
      </section>

      <section className="resume-card">
        <h3 className="subsection-title">5. Skills Categorized (Comma-Separated)</h3>
        {(
          [
            ['programmingLanguages', 'Programming Languages'],
            ['frameworks', 'Frameworks'],
            ['libraries', 'Libraries'],
            ['databases', 'Databases'],
            ['developmentTools', 'Development Tools'],
            ['cloudTechnologies', 'Cloud Technologies'],
            ['technicalSkills', 'Technical Skills & Concepts'],
          ] as const
        ).map(([key, label]) => (
          <div key={key} className="field-group">
            <FieldHeader label={label} field={fields[key]} onVerify={() => verifyField(key)} />
            <input
              type="text"
              aria-label={label}
              placeholder="Unknown"
              value={(fields[key].value ?? []).join(', ')}
              onChange={(e) => updateListField(key, e.target.value)}
            />
          </div>
        ))}
      </section>

      <section className="resume-card">
        <h3 className="subsection-title">6. Certifications & Achievements</h3>
        <div className="field-group">
          <FieldHeader
            label="Certifications"
            field={fields.certifications}
            onVerify={() => verifyField('certifications')}
          />
          <input
            type="text"
            aria-label="Certifications"
            placeholder="Unknown (comma-separated)"
            value={(fields.certifications.value ?? []).join(', ')}
            onChange={(e) => updateListField('certifications', e.target.value)}
          />
        </div>
        <div className="field-group">
          <FieldHeader
            label="Achievements"
            field={fields.achievements}
            onVerify={() => verifyField('achievements')}
          />
          <input
            type="text"
            aria-label="Achievements"
            placeholder="Unknown (comma-separated)"
            value={(fields.achievements.value ?? []).join(', ')}
            onChange={(e) => updateListField('achievements', e.target.value)}
          />
        </div>
      </section>
    </div>
  );
}
