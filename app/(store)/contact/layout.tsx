import { Metadata } from 'next';
import { getDomainBrand, stripBrandSuffix } from '@/lib/utils/getDomainBrand';

export async function generateMetadata(): Promise<Metadata> {
  const brand = await getDomainBrand();
  const siteUrl = `${brand.protocol}://${brand.domain}`;
  const title = `Contact Us | ${brand.name}`;
  return {
    // The root layout title template appends the brand — never append it here.
    title: stripBrandSuffix(title, brand.name),
    description: `Get in touch with ${brand.name}. We'd love to hear from you.`,
    alternates: { canonical: `${siteUrl}/contact` },
    openGraph: {
      siteName: brand.name,
      url: `${siteUrl}/contact`,
      title,
      description: `Get in touch with ${brand.name}. We'd love to hear from you.`,
    },
    twitter: {
      title,
      description: `Get in touch with ${brand.name}. We'd love to hear from you.`,
    },
  };
}

export default function ContactLayout({ children }: { children: React.ReactNode }) {
  return children;
}
