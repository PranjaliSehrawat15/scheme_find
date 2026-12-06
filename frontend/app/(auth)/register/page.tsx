"use client";

import { type SelectHTMLAttributes, useEffect, useId, useRef, useState } from "react";
import gsap from "gsap";
import { Button } from "@/components/ui/button";
import { LogoIcon } from "@/components/ui/logo";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/lib/supabase";
import Link from "next/link";

const steps = ["Account", "Demographics", "Economic", "Review"];

type RegisterForm = {
  email: string;
  password: string;
  full_name: string;
  age: string;
  gender: string;
  state: string;
  district: string;
  annual_income: string;
  occupation: string;
  social_category: string;
  disability_status: string;
  family_size: string;
  has_bpl_card: boolean;
  land_owned_acres: string;
  education_level: string;
};

type FieldErrors = Partial<Record<keyof RegisterForm, string>>;

const FIELD_LABELS: Partial<Record<keyof RegisterForm, string>> = {
  full_name: "Full name",
  email: "Email",
  password: "Password",
  age: "Date of birth",
  gender: "Gender",
  social_category: "Social category",
  state: "State of residence",
  district: "District",
  annual_income: "Annual household income",
  occupation: "Occupation",
  education_level: "Education level",
  family_size: "Family size",
  land_owned_acres: "Land owned",
};

const GENDER_LABELS: Record<string, string> = {
  male: "Male",
  female: "Female",
  other: "Other",
};

const CATEGORY_LABELS: Record<string, string> = {
  general: "General",
  obc: "OBC",
  sc: "SC",
  st: "ST",
  ews: "EWS",
};

const OCCUPATION_LABELS: Record<string, string> = {
  farmer: "Farmer",
  daily_wage: "Daily wage worker",
  self_employed: "Self-employed",
  salaried: "Salaried",
  student: "Student",
  unemployed: "Unemployed",
  other: "Other",
};

const EDUCATION_LABELS: Record<string, string> = {
  none: "No formal education",
  primary: "Primary",
  secondary: "Secondary",
  higher_secondary: "Higher secondary",
  graduate: "Graduate",
  postgraduate: "Postgraduate",
};

const DISABILITY_LABELS: Record<string, string> = {
  none: "No disability",
  physical: "Physical disability (40%+)",
  visual: "Visual impairment",
  hearing: "Hearing impairment",
  multiple: "Multiple disabilities",
};

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Parse YYYY-MM-DD in local time and return integer age, or null if invalid. */
function calculateAge(dobString: string): number | null {
  if (!dobString) return null;
  const parts = dobString.split("-").map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return null;
  const [year, month, day] = parts;
  const birthDate = new Date(year, month - 1, day);
  if (
    birthDate.getFullYear() !== year ||
    birthDate.getMonth() !== month - 1 ||
    birthDate.getDate() !== day
  ) {
    return null;
  }
  const today = new Date();
  let age = today.getFullYear() - year;
  const monthDiff = today.getMonth() - (month - 1);
  if (monthDiff < 0 || (monthDiff === 0 && today.getDate() < day)) {
    age--;
  }
  return age;
}

function validateAccountStep(form: RegisterForm): FieldErrors {
  const errors: FieldErrors = {};
  if (!form.full_name.trim()) errors.full_name = "Please enter your full name.";
  if (!form.email.trim()) {
    errors.email = "Please enter your email address.";
  } else if (!EMAIL_PATTERN.test(form.email.trim())) {
    errors.email = "Please enter a valid email address.";
  }
  if (!form.password) {
    errors.password = "Please enter a password.";
  } else if (form.password.length < 6) {
    errors.password = "Password must be at least 6 characters.";
  }
  return errors;
}

function validateDemographicsStep(form: RegisterForm): FieldErrors {
  const errors: FieldErrors = {};
  if (!form.age) {
    errors.age = "Please select your date of birth.";
  } else {
    const computedAge = calculateAge(form.age);
    if (computedAge === null) errors.age = "Please enter a valid date of birth.";
    else if (computedAge < 0) errors.age = "Date of birth cannot be in the future.";
    else if (computedAge > 120) errors.age = "Please enter a realistic date of birth.";
  }
  if (!form.gender) errors.gender = "Please select your gender.";
  if (!form.social_category) errors.social_category = "Please select your social category.";
  if (!form.state) errors.state = "Please select your state of residence.";
  if (!form.district.trim()) errors.district = "Please enter your district.";
  return errors;
}

function validateEconomicStep(form: RegisterForm): FieldErrors {
  const errors: FieldErrors = {};
  const incomeRaw = form.annual_income.trim();
  if (incomeRaw === "") {
    errors.annual_income = "Please enter your annual household income (enter 0 if none).";
  } else {
    const income = Number(incomeRaw);
    if (!Number.isFinite(income) || income < 0) {
      errors.annual_income = "Annual household income must be 0 or greater.";
    }
  }
  if (!form.occupation) errors.occupation = "Please select your occupation.";
  if (!form.education_level) errors.education_level = "Please select your education level.";
  const familyRaw = form.family_size.trim();
  if (familyRaw === "") {
    errors.family_size = "Please enter your family size.";
  } else {
    const size = Number(familyRaw);
    if (!Number.isSafeInteger(size) || size < 1 || size > 50) {
      errors.family_size = "Family size must be a whole number between 1 and 50.";
    }
  }
  const landRaw = form.land_owned_acres.trim();
  if (landRaw !== "") {
    const land = Number(landRaw);
    if (!Number.isFinite(land) || land < 0) {
      errors.land_owned_acres = "Land owned must be 0 or greater.";
    }
  }
  return errors;
}

function validateRegistrationStep(step: number, form: RegisterForm): FieldErrors {
  if (step === 0) return validateAccountStep(form);
  if (step === 1) return validateDemographicsStep(form);
  if (step === 2) return validateEconomicStep(form);
  return {};
}

function summarizeStepErrors(fieldErrors: FieldErrors): string {
  const entries = Object.entries(fieldErrors) as [keyof RegisterForm, string][];
  if (entries.length === 0) return "";
  if (entries.length === 1) return entries[0][1];
  const labels = entries.map(([key]) => FIELD_LABELS[key] ?? key);
  return `Please complete the required fields: ${labels.join(", ")}.`;
}

function SelectField({
  label,
  error,
  id,
  className,
  children,
  ...props
}: SelectHTMLAttributes<HTMLSelectElement> & { label: string; error?: string }) {
  const generatedId = useId();
  const selectId = id ?? generatedId;
  const errorId = `${selectId}-error`;
  return (
    <div className="space-y-1.5">
      <label htmlFor={selectId} className="block text-sm font-medium text-ink-navy">{label}</label>
      <select
        id={selectId}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : undefined}
        className={cn(
          "block w-full rounded-lg border-2 border-ink-navy/15 bg-white px-3.5 py-2.5 text-sm text-ink-navy focus:border-signal-orange focus:outline-none",
          error && "border-red-400 focus:border-red-500",
          className,
        )}
        {...props}
      >
        {children}
      </select>
      {error && <p id={errorId} className="text-xs text-red-500">{error}</p>}
    </div>
  );
}

export default function RegisterPage() {
  const { signUp, signOut } = useAuth();
  const [step, setStep] = useState(0);
  const [submitError, setSubmitError] = useState("");
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [busy, setBusy] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const pageRef = useRef<HTMLDivElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const redirectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [form, setForm] = useState<RegisterForm>({
    email: "", password: "", full_name: "",
    age: "", gender: "",
    state: "", district: "",
    annual_income: "", occupation: "",
    social_category: "",
    disability_status: "none",
    family_size: "", has_bpl_card: false,
    land_owned_acres: "", education_level: "",
  });

  useEffect(() => {
    try {
      const rgEls = pageRef.current?.querySelectorAll(".rg-hero, .rg-card");
      if (rgEls?.length) gsap.killTweensOf(rgEls);
      const ctx = gsap.context(() => {
        gsap.fromTo(".rg-hero", { opacity: 0, y: 16 }, { opacity: 1, y: 0, duration: 0.4, ease: "power2.out", clearProps: "all" });
        gsap.fromTo(".rg-card", { opacity: 0, y: 20 }, { opacity: 1, y: 0, duration: 0.5, delay: 0.15, ease: "power2.out", clearProps: "all" });
      }, pageRef);
      return () => ctx.revert();
    } catch { return; }
  }, []);

  useEffect(() => {
    return () => {
      if (redirectTimerRef.current) clearTimeout(redirectTimerRef.current);
    };
  }, []);

  async function handleSubmit() {
    if (busy || submitted) return;
    setSubmitError("");
    setBusy(true);

    const calculatedAge = calculateAge(form.age) ?? 0;

    const profileData = {
      full_name: form.full_name.trim(),
      age: calculatedAge,
      gender: form.gender || "other",
      state: form.state || "",
      district: form.district.trim(),
      annual_income: Number(form.annual_income.trim()) || 0,
      occupation: form.occupation || "other",
      social_category: form.social_category || "general",
      disability_status: form.disability_status || "none",
      family_size: Number(form.family_size.trim()) || 1,
      has_bpl_card: form.has_bpl_card,
      land_owned_acres: Number(form.land_owned_acres.trim()) || 0,
      education_level: form.education_level || "none",
    };

    const { error: signUpError, data } = await signUp(
      form.email.trim(),
      form.password,
      form.full_name.trim(),
      profileData,
    );
    if (signUpError) {
      setSubmitError(signUpError);
      setBusy(false);
      return;
    }

    // Only attempt direct RLS-protected upsert when a live session exists;
    // unconfirmed signups rely on the DB trigger + self-heal on first sign-in.
    if (data?.user && data?.session && supabase) {
      const payload = {
        user_id: data.user.id,
        ...profileData,
        is_current: true,
      };
      const { error: upsertError } = await supabase
        .from("citizen_profiles")
        .upsert(payload, { onConflict: "user_id" });
      if (upsertError) {
        console.warn("Direct profile upsert deferred to trigger fallback:", upsertError.message);
      }
    }

    setSubmitted(true);
    setBusy(false);

    // Completely flush any auto-login session from registration and redirect to login
    redirectTimerRef.current = setTimeout(async () => {
      await signOut("/login");
    }, 2000);
  }

  function update<T extends keyof RegisterForm>(key: T, value: RegisterForm[T]) {
    setForm((prev) => ({ ...prev, [key]: value }));
    setFieldErrors((prev) => {
      if (!prev[key]) return prev;
      const { [key]: _removed, ...rest } = prev;
      return rest;
    });
    if (submitError) setSubmitError("");
  }

  const displayError = submitError || summarizeStepErrors(fieldErrors);

  function handleNextStep() {
    const nextFieldErrors = validateRegistrationStep(step, form);
    if (Object.keys(nextFieldErrors).length > 0) {
      setFieldErrors(nextFieldErrors);
      setSubmitError("");
      requestAnimationFrame(() => {
        formRef.current?.querySelector<HTMLElement>("[aria-invalid='true']")?.focus();
      });
      return;
    }
    setFieldErrors({});
    setSubmitError("");
    setStep(step + 1);
  }

  return (
    <div ref={pageRef} className="flex min-h-screen flex-col">
      <main className="flex flex-1 items-center justify-center bg-gradient-to-b from-white to-warm-paper px-4 py-12">
        <div className="w-full max-w-lg">
          <div className="rg-hero text-center sm:text-left">
            <div className="mx-auto flex h-14 w-14 items-center justify-center sm:mx-0">
              <LogoIcon className="w-12 h-12 shadow-md shadow-[#D5851F]/25" />
            </div>
            <h1 className="mt-4 font-display text-2xl font-semibold tracking-tight text-ink-navy">Create your account</h1>
            <p className="mt-1 text-sm text-slate-blue">Fill in your details once. We match you against every scheme.</p>
          </div>

          {/* Progress bar */}
          <div className="rg-card mt-8">
            <div className="flex items-center justify-between">
              {steps.map((s, i) => (
                <div key={s} className="flex items-center">
                  {i > 0 && <div className={cn("h-0.5 w-8 sm:w-16", i <= step ? "bg-signal-orange" : "bg-ink-navy/10")} />}
                  <div className={cn(
                    "flex h-8 w-8 items-center justify-center rounded-full text-xs font-semibold transition-all sm:h-9 sm:w-9",
                    i < step ? "bg-signal-orange text-white shadow-sm" : i === step ? "border-2 border-signal-orange bg-signal-orange/10 text-signal-orange" : "border-2 border-ink-navy/15 bg-white text-slate-blue-400"
                  )}>
                    {i < step ? <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={3}><path d="M5 13l4 4L19 7" /></svg> : i + 1}
                  </div>
                </div>
              ))}
            </div>
            <div className="mt-2 flex justify-between px-0.5">
              {steps.map((s, i) => (
                <span key={s} className={cn("hidden text-xs font-medium sm:block", i === step ? "text-signal-orange" : "text-slate-blue-400")}>{s}</span>
              ))}
            </div>
          </div>

          {submitted ? (
            <div className="rg-card mt-6 rounded-2xl border border-verified-teal/20 bg-white p-8 text-center shadow-sm">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-verified-teal/10">
                <svg className="h-6 w-6 text-verified-teal" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.5}><path d="M5 13l4 4L19 7" /></svg>
              </div>
              <h2 className="mt-4 font-display text-xl font-semibold text-ink-navy">Account created!</h2>
              <p className="mt-2 text-sm text-slate-blue">Check your email to confirm your account, then sign in to complete your profile.</p>
            </div>
          ) : (
            <form
              ref={formRef}
              noValidate
              onSubmit={(e) => {
                e.preventDefault();
                if (step < steps.length - 1) {
                  handleNextStep();
                } else {
                  void handleSubmit();
                }
              }}
              className="rg-card mt-6 rounded-2xl border border-ink-navy/10 bg-white p-6 shadow-sm sm:p-8"
            >
              {step === 0 && (
                <div className="space-y-4">
                  <h2 className="font-display text-xl font-semibold text-ink-navy">Create your account</h2>
                  <p className="text-sm text-slate-blue">You&apos;ll use this to access your dashboard.</p>
                  <Input label="Full name" placeholder="As on Aadhaar" autoComplete="off" value={form.full_name} error={fieldErrors.full_name} onChange={(e) => update("full_name", e.target.value)} />
                  <Input label="Email" type="email" placeholder="you@example.com" autoComplete="new-email" value={form.email} error={fieldErrors.email} onChange={(e) => update("email", e.target.value)} />
                  <Input label="Password" type="password" placeholder="At least 6 characters" autoComplete="new-password" value={form.password} error={fieldErrors.password} onChange={(e) => update("password", e.target.value)} />
                </div>
              )}

              {step === 1 && (
                <div className="space-y-4">
                  <h2 className="font-display text-xl font-semibold text-ink-navy">About you</h2>
                  <p className="text-sm text-slate-blue">Basic details help us find the right schemes.</p>
                  <Input label="Date of birth" type="date" value={form.age} error={fieldErrors.age} onChange={(e) => update("age", e.target.value)} />
                  <SelectField label="Gender" value={form.gender} error={fieldErrors.gender} onChange={(e) => update("gender", e.target.value)}>
                    <option value="">Select gender</option>
                    <option value="male">Male</option>
                    <option value="female">Female</option>
                    <option value="other">Other</option>
                  </SelectField>
                  <SelectField label="Social category" value={form.social_category} error={fieldErrors.social_category} onChange={(e) => update("social_category", e.target.value)}>
                    <option value="">Select category</option>
                    <option value="general">General</option><option value="obc">OBC</option><option value="sc">SC</option><option value="st">ST</option><option value="ews">EWS</option>
                  </SelectField>
                  <SelectField label="State of residence" value={form.state} error={fieldErrors.state} onChange={(e) => update("state", e.target.value)}>
                    <option value="">Select state</option>
                    <option>Andhra Pradesh</option><option>Arunachal Pradesh</option><option>Assam</option><option>Bihar</option>
                    <option>Chhattisgarh</option><option>Goa</option><option>Gujarat</option><option>Haryana</option>
                    <option>Himachal Pradesh</option><option>Jharkhand</option><option>Karnataka</option><option>Kerala</option>
                    <option>Madhya Pradesh</option><option>Maharashtra</option><option>Manipur</option><option>Meghalaya</option>
                    <option>Mizoram</option><option>Nagaland</option><option>Odisha</option><option>Punjab</option>
                    <option>Rajasthan</option><option>Sikkim</option><option>Tamil Nadu</option><option>Telangana</option>
                    <option>Tripura</option><option>Uttar Pradesh</option><option>Uttarakhand</option><option>West Bengal</option>
                    <option disabled>──────────</option>
                    <option>Andaman &amp; Nicobar Islands</option><option>Chandigarh</option><option>Dadra &amp; Nagar Haveli &amp; Daman &amp; Diu</option>
                    <option>Delhi</option><option>Jammu &amp; Kashmir</option><option>Ladakh</option><option>Lakshadweep</option>
                    <option>Puducherry</option>
                  </SelectField>
                  <Input label="District" placeholder="e.g. Cuttack" value={form.district} error={fieldErrors.district} onChange={(e) => update("district", e.target.value)} />
                </div>
              )}

              {step === 2 && (
                <div className="space-y-4">
                  <h2 className="font-display text-xl font-semibold text-ink-navy">Economic indicators</h2>
                  <p className="text-sm text-slate-blue">Used to determine means-tested scheme eligibility.</p>
                  <Input label="Annual household income (₹)" type="number" min={0} step="any" placeholder="e.g. 300000" value={form.annual_income} error={fieldErrors.annual_income} onChange={(e) => update("annual_income", e.target.value)} />
                  <SelectField label="Occupation" value={form.occupation} error={fieldErrors.occupation} onChange={(e) => update("occupation", e.target.value)}>
                    <option value="">Select occupation</option>
                    <option value="farmer">Farmer</option>
                    <option value="daily_wage">Daily wage worker</option>
                    <option value="self_employed">Self-employed</option>
                    <option value="salaried">Salaried</option>
                    <option value="student">Student</option>
                    <option value="unemployed">Unemployed</option>
                    <option value="other">Other</option>
                  </SelectField>
                  <SelectField label="Education level" value={form.education_level} error={fieldErrors.education_level} onChange={(e) => update("education_level", e.target.value)}>
                    <option value="">Select education level</option>
                    <option value="none">No formal education</option>
                    <option value="primary">Primary</option>
                    <option value="secondary">Secondary</option>
                    <option value="higher_secondary">Higher secondary</option>
                    <option value="graduate">Graduate</option>
                    <option value="postgraduate">Postgraduate</option>
                  </SelectField>
                  <Input label="Family size" type="number" min={1} placeholder="e.g. 4" value={form.family_size} error={fieldErrors.family_size} onChange={(e) => update("family_size", e.target.value)} />
                  <Input label="Land owned (acres)" type="number" min={0} step="any" placeholder="e.g. 2.5" value={form.land_owned_acres} error={fieldErrors.land_owned_acres} onChange={(e) => update("land_owned_acres", e.target.value)} />
                  <div className="space-y-3">
                    <label className="flex items-center gap-3 rounded-lg bg-warm-paper/50 px-4 py-3">
                      <input type="checkbox" className="h-4 w-4 rounded border-ink-navy/20 text-signal-orange focus:ring-signal-orange" checked={form.has_bpl_card} onChange={(e) => update("has_bpl_card", e.target.checked)} />
                      <span className="text-sm text-ink-navy">I have a BPL (Below Poverty Line) ration card</span>
                    </label>
                    <SelectField label="Disability status" value={form.disability_status} onChange={(e) => update("disability_status", e.target.value)}>
                      <option value="none">No disability</option>
                      <option value="physical">Physical disability (40%+)</option>
                      <option value="visual">Visual impairment</option>
                      <option value="hearing">Hearing impairment</option>
                      <option value="multiple">Multiple disabilities</option>
                    </SelectField>
                  </div>
                </div>
              )}

              {step === 3 && (
                <div className="space-y-4">
                  <h2 className="font-display text-xl font-semibold text-ink-navy">Review your profile</h2>
                  <p className="text-sm text-slate-blue">You can edit any detail later from your profile page.</p>
                  <div className="rounded-xl border border-ink-navy/10 bg-warm-paper/50 divide-y divide-ink-navy/8 overflow-hidden">
                    {[
                      { label: "Name", value: form.full_name.trim() },
                      { label: "Email", value: form.email.trim() },
                      { label: "Age", value: `${calculateAge(form.age) ?? 0} years` },
                      { label: "Gender", value: GENDER_LABELS[form.gender] ?? form.gender },
                      { label: "Social category", value: CATEGORY_LABELS[form.social_category] ?? form.social_category },
                      { label: "Location", value: `${form.district.trim()}, ${form.state}` },
                      { label: "Annual income", value: `₹${Number(form.annual_income.trim() || 0).toLocaleString("en-IN")}` },
                      { label: "Occupation", value: OCCUPATION_LABELS[form.occupation] ?? form.occupation },
                      { label: "Education", value: EDUCATION_LABELS[form.education_level] ?? form.education_level },
                      { label: "Family size", value: form.family_size.trim() },
                      { label: "Land owned", value: `${Number(form.land_owned_acres.trim() || 0)} acres` },
                      { label: "BPL card", value: form.has_bpl_card ? "Yes" : "No" },
                      { label: "Disability", value: DISABILITY_LABELS[form.disability_status] ?? form.disability_status },
                    ].map((item) => (
                      <div key={item.label} className="flex justify-between gap-4 px-4 py-3 text-sm">
                        <span className="text-slate-blue-400">{item.label}</span>
                        <span className="text-right font-medium text-ink-navy">{item.value}</span>
                      </div>
                    ))}
                  </div>

                  <div className="rounded-xl bg-verified-teal/5 px-4 py-3">
                    <div className="flex items-start gap-3">
                      <svg className="mt-0.5 h-5 w-5 flex-shrink-0 text-verified-teal" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
                        <path d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
                      </svg>
                      <p className="text-xs text-slate-blue">Your data is encrypted and never shared. By creating an account, you agree to our Terms of Service and Privacy Policy.</p>
                    </div>
                  </div>
                </div>
              )}

              {displayError && (
                <p role="alert" className="mt-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-600">{displayError}</p>
              )}

              {/* Navigation */}
              <div className="mt-6 flex justify-between">
                {step > 0 ? (
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => {
                      setFieldErrors({});
                      setSubmitError("");
                      setStep(step - 1);
                    }}
                    disabled={busy}
                  >
                    <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}><path d="M19 12H5M12 19l-7-7 7-7" /></svg>
                    Back
                  </Button>
                ) : <div />}
                {step < steps.length - 1 ? (
                  <Button type="submit">
                    Continue
                    <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}><path d="M5 12h14M12 5l7 7-7 7" /></svg>
                  </Button>
                ) : (
                  <Button type="submit" disabled={busy}>
                    {busy ? "Creating account…" : "Create account"}
                  </Button>
                )}
              </div>
            </form>
          )}

          <p className="mt-6 text-center text-sm text-slate-blue">
            Already have an account?{" "}
            <Link href="/login" className="font-semibold text-signal-orange transition-colors hover:text-signal-orange-600">Sign in</Link>
          </p>
        </div>
      </main>
    </div>
  );
}
