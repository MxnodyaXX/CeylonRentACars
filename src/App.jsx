import { useCallback, useState } from 'react';
import { IconSprite } from './components/Icon';
import PageLoader from './components/PageLoader';
import Header from './components/Header';
import Hero from './components/Hero';
import PopularVehicles from './components/PopularVehicles';
import { Categories, Faq, HowItWorks, Locations, Promo, Reviews, WeddingCars, WhyUs } from './components/Sections';
import Footer from './components/Footer';
import { useApp } from './context/AppContext';
import { useScrollReveal } from './hooks/useMotion';
import { HERO_ART } from './data/site';
import { preloadHero } from './lib/fleet';
import VehicleModal from './components/VehicleModal';
import AllVehicles from './components/AllVehicles';
import FeedbackPage from './components/FeedbackPage';
import BookingPage from './components/BookingPage';
import AlternativesPage from './components/AlternativesPage';
import PortalPage from './components/PortalPage';
import BookingAgreementPage from './components/BookingAgreementPage';
import PartnerPage from './components/PartnerPage';
import WeddingPage from './components/WeddingPage';
import AssistantChat from './components/AssistantChat';
import { useLinkInterception, useRoute } from './lib/router';
import { usePageSeo } from './lib/seo';
import { initAnalytics, useClickTracking, usePageViews } from './lib/analytics';
import ConsentBanner from './components/ConsentBanner';
import { ChristmasBar, ChristmasSnow } from './components/Christmas';

// Analytics only starts here if the visitor accepted on an earlier visit
initAnalytics();

function Toast() {
  const { toast } = useApp();
  return (
    <div className={`toast${toast.visible ? ' is-show' : ''}`} role="status" aria-live="polite">
      {toast.message}
    </div>
  );
}

export default function App() {
  // True once the loader rows start to split; everything else times its entrance from here
  const [revealed, setRevealed] = useState(false);
  // Started once: the loader holds until the first admin-listed car's photo is ready
  const [heroReady] = useState(() => preloadHero(HERO_ART.img));
  const onReveal = useCallback(() => {
    document.documentElement.classList.remove('is-loading'); // un-pauses the CSS entrance animations
    setRevealed(true);
  }, []);

  useScrollReveal(revealed);
  useLinkInterception();
  const { path, search } = useRoute();
  usePageSeo(path);
  usePageViews(path);
  useClickTracking();

  return (
    <>
      <IconSprite />
      <PageLoader heroReady={heroReady} onReveal={onReveal} />
      <ChristmasBar />
      <Header />
      {path === '/vehicles' ? (
        <AllVehicles search={search} />
      ) : path === '/feedback' ? (
        <FeedbackPage search={search} />
      ) : path === '/book' ? (
        <BookingPage search={search} />
      ) : path === '/alternatives' ? (
        <AlternativesPage search={search} />
      ) : path.startsWith('/booking-agreement/') ? (
        <BookingAgreementPage token={path.slice('/booking-agreement/'.length)} />
      ) : path === '/my-bookings' ? (
        <PortalPage search={search} />
      ) : path === '/list-your-vehicle' ? (
        <PartnerPage />
      ) : path === '/wedding-cars' ? (
        <WeddingPage />
      ) : (
        <main>
          <Hero revealed={revealed} />
          <PopularVehicles />
          <Categories />
          <WeddingCars />
          <Locations />
          <HowItWorks />
          <WhyUs />
          <Promo />
          <Reviews />
          <Faq />
        </main>
      )}
      <Footer />
      <ChristmasSnow />
      <ConsentBanner />
      <VehicleModal />
      <AssistantChat />
      <Toast />
    </>
  );
}
