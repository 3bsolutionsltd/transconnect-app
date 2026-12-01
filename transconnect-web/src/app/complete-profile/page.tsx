'use client';

import React, { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import toast from 'react-hot-toast';
import { isAxiosError } from 'axios';
import { Container, Heading, Lead, StyledButton, StyledCard } from '@/components/styled';
import { useAuth } from '@/contexts/AuthContext';

export default function CompleteProfilePage() {
  const router = useRouter();
  const { loading, profileSetupRequired, profileIdentity, completeProfile } = useAuth();
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [phone, setPhone] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (profileIdentity) {
      setFirstName(profileIdentity.firstName);
      setLastName(profileIdentity.lastName);
    }
  }, [profileIdentity]);

  useEffect(() => {
    if (!loading && !profileSetupRequired) router.replace('/search');
  }, [loading, profileSetupRequired, router]);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitting(true);
    try {
      await completeProfile({ firstName: firstName.trim(), lastName: lastName.trim(), phone: phone.trim() });
      toast.success('Your TransConnect profile is ready.');
      router.replace('/search');
    } catch (error: unknown) {
      const message = isAxiosError<{ error?: string }>(error) ? error.response?.data?.error : null;
      toast.error(message || 'Unable to complete your profile. Please try again.');
    } finally {
      setSubmitting(false);
    }
  }

  if (loading || !profileSetupRequired) return null;

  return (
    <main className="min-h-screen bg-[#f5f8fe] py-12">
      <Container className="max-w-xl">
        <StyledCard hover={false}>
          <Heading as="h1" className="text-[#192c45]">Finish setting up your account</Heading>
          <Lead className="mt-2 text-[#6f86a7]">
            Add your name and phone number to use your TransConnect account for bookings.
          </Lead>
          {profileIdentity?.email && (
            <p className="mt-4 text-sm text-[#5c708f]">Signed in as {profileIdentity.email}</p>
          )}
          <form onSubmit={handleSubmit} className="mt-6 space-y-4">
            <div>
              <label htmlFor="firstName" className="tc-label">First name</label>
              <input
                id="firstName"
                className="tc-input"
                autoComplete="given-name"
                value={firstName}
                onChange={(event) => setFirstName(event.target.value)}
                minLength={2}
                required
              />
            </div>
            <div>
              <label htmlFor="lastName" className="tc-label">Last name</label>
              <input
                id="lastName"
                className="tc-input"
                autoComplete="family-name"
                value={lastName}
                onChange={(event) => setLastName(event.target.value)}
                minLength={2}
                required
              />
            </div>
            <div>
              <label htmlFor="phone" className="tc-label">Phone number</label>
              <input
                id="phone"
                type="tel"
                className="tc-input"
                autoComplete="tel"
                placeholder="+256 700 123456"
                value={phone}
                onChange={(event) => setPhone(event.target.value)}
                required
              />
            </div>
            <StyledButton type="submit" variant="primary" size="lg" className="w-full" disabled={submitting}>
              {submitting ? 'Saving profile...' : 'Continue'}
            </StyledButton>
          </form>
        </StyledCard>
      </Container>
    </main>
  );
}
