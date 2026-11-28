'use strict';

(() => {
  const slides = Array.from(document.querySelectorAll('.hero__bg'));
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  if (slides.length < 2 || reducedMotion.matches) return;

  let activeIndex = slides.findIndex((slide) => slide.classList.contains('is-active'));
  if (activeIndex < 0) activeIndex = 0;
  let timer = null;

  const showNextSlide = () => {
    slides[activeIndex].classList.remove('is-active');
    activeIndex = (activeIndex + 1) % slides.length;
    slides[activeIndex].classList.add('is-active');
  };

  const stop = () => {
    window.clearInterval(timer);
    timer = null;
  };
  const start = () => {
    if (timer || document.hidden || reducedMotion.matches) return;
    timer = window.setInterval(showNextSlide, 7000);
  };

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stop();
    else start();
  });
  reducedMotion.addEventListener('change', () => {
    if (reducedMotion.matches) stop();
    else start();
  });
  start();
})();
