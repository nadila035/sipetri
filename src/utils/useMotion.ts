import { useEffect, useLayoutEffect, type RefObject } from "react"
import Lenis from "lenis"
import { gsap } from "gsap"
import { ScrollTrigger } from "gsap/ScrollTrigger"

gsap.registerPlugin(ScrollTrigger)

let activeLenisInstance: Lenis | null = null

export function refreshScrollLayout() {
  activeLenisInstance?.resize()
  ScrollTrigger.refresh()
}

export function scrollToTarget(
  target: number | string | HTMLElement,
  options?: { immediate?: boolean; offset?: number; duration?: number },
) {
  if (typeof window === "undefined") return
  if (activeLenisInstance) {
    activeLenisInstance.scrollTo(target, {
      immediate: options?.immediate ?? false,
      offset: options?.offset ?? 0,
      ...(typeof options?.duration === "number"
        ? { duration: options.duration }
        : {}),
    })
    return
  }
  if (typeof target === "number") {
    window.scrollTo({
      top: target,
      behavior: options?.immediate ? "auto" : "smooth",
    })
  } else if (typeof target === "string") {
    const el = document.querySelector<HTMLElement>(target)
    if (!el) return
    const top = Math.max(
      0,
      el.getBoundingClientRect().top + window.scrollY + (options?.offset ?? 0),
    )
    window.scrollTo({
      top,
      behavior: options?.immediate ? "auto" : "smooth",
    })
  } else {
    const top = Math.max(
      0,
      target.getBoundingClientRect().top +
        window.scrollY +
        (options?.offset ?? 0),
    )
    window.scrollTo({
      top,
      behavior: options?.immediate ? "auto" : "smooth",
    })
  }
}

export function useSmoothScroll(routeKey?: string, enabled = true) {
  useEffect(() => {
    if (typeof window === "undefined" || !enabled) return

    const reducedMotionQuery = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    )
    const printQuery = window.matchMedia("print")
    if (reducedMotionQuery.matches || printQuery.matches) {
      return
    }

    const lenis = new Lenis({
      duration: 1.12,
      easing: (t: number) => Math.min(1, 1.001 - Math.pow(2, -10 * t)),
      smoothWheel: true,
      wheelMultiplier: 0.92,
      touchMultiplier: 1.15,
      autoRaf: false,
      prevent: (node: HTMLElement | null) => {
        if (!node || typeof node.closest !== "function") return false
        return Boolean(
          node.closest(
            "[data-lenis-prevent], [role='dialog'][aria-modal='true'], .official-grid-scroll, .admin-table-wrap, .detail-scroll-body, .print-canvas, .triwulan-row-modal-body, .portal-modal-dialog, .staff-notification-list, .account-popover, .admin-master-export-menu, .organization-select-panel, .monitoring-unit-list, .monitoring-follow-up",
          ),
        )
      },
    })

    activeLenisInstance = lenis
    document.documentElement.classList.add("lenis", "lenis-smooth")

    const onLenisScroll = () => {
      ScrollTrigger.update()
      const maxScroll = Math.max(
        1,
        document.documentElement.scrollHeight - window.innerHeight,
      )
      const progress = Math.min(1, Math.max(0, window.scrollY / maxScroll))
      document.documentElement.style.setProperty(
        "--scroll-progress",
        progress.toFixed(4),
      )
    }

    lenis.on("scroll", onLenisScroll)

    const tick = (timeSeconds: number) => {
      lenis.raf(timeSeconds * 1000)
    }

    gsap.ticker.add(tick)
    gsap.ticker.lagSmoothing(0)

    const syncDialogLock = () => {
      const hasOpenDialog = Boolean(
        document.querySelector('[role="dialog"][aria-modal="true"]'),
      )
      if (hasOpenDialog) {
        lenis.stop()
      } else {
        lenis.start()
      }
    }

    const observer = new MutationObserver(syncDialogLock)
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["aria-modal", "class"],
    })
    syncDialogLock()

    const handleBeforePrint = () => {
      lenis.stop()
    }
    const handleAfterPrint = () => {
      syncDialogLock()
      lenis.resize()
      ScrollTrigger.refresh()
    }
    window.addEventListener("beforeprint", handleBeforePrint)
    window.addEventListener("afterprint", handleAfterPrint)

    return () => {
      window.removeEventListener("beforeprint", handleBeforePrint)
      window.removeEventListener("afterprint", handleAfterPrint)
      observer.disconnect()
      gsap.ticker.remove(tick)
      lenis.off("scroll", onLenisScroll)
      lenis.destroy()
      if (activeLenisInstance === lenis) {
        activeLenisInstance = null
      }
      document.documentElement.classList.remove(
        "lenis",
        "lenis-smooth",
        "lenis-stopped",
      )
      document.documentElement.style.removeProperty("--scroll-progress")
    }
  }, [enabled])

  useEffect(() => {
    if (typeof window === "undefined" || !enabled || !routeKey) return
    if (activeLenisInstance) {
      activeLenisInstance.scrollTo(0, { immediate: true })
      activeLenisInstance.resize()
    } else {
      window.scrollTo({ top: 0 })
    }
    const rafId = window.requestAnimationFrame(() => {
      ScrollTrigger.refresh()
    })
    return () => window.cancelAnimationFrame(rafId)
  }, [routeKey, enabled])
}

export function usePageMotion(
  root: RefObject<HTMLDivElement | null>,
  route: string,
) {
  useLayoutEffect(() => {
    const element = root.current
    if (!element) return

    const media = gsap.matchMedia()

    const context = gsap.context(() => {
      media.add("screen and (prefers-reduced-motion: no-preference)", () => {
        const small = window.matchMedia("(max-width: 700px)").matches
        const distance = small ? 12 : 22

        const intro = gsap.timeline({
          defaults: { ease: "power3.out", clearProps: "transform,opacity" },
        })

        const heading = element.querySelector(
          ".welcome-copy, .admin-page > h1, .report-heading",
        )
        if (heading) {
          intro.from(heading, { y: distance, opacity: 0.72, duration: 0.58 })
        }

        const deadline = element.querySelector(".deadline-card")
        if (deadline) {
          intro.from(
            deadline,
            { x: small ? 0 : 18, y: small ? 10 : 0, duration: 0.62 },
            0.1,
          )
        }

        const identityBlocks = element.querySelectorAll(
          ".report-identity > .identity-block, .overdue-period-bar",
        )
        if (identityBlocks.length) {
          intro.from(
            identityBlocks,
            {
              y: 14,
              opacity: 0.78,
              duration: 0.5,
              stagger: 0.06,
            },
            0.12,
          )
        }

        const summaryItems = element.querySelectorAll(
          ".report-summary > div, .history-stats > div",
        )
        if (summaryItems.length) {
          intro.from(
            summaryItems,
            {
              y: 12,
              opacity: 0.8,
              duration: 0.45,
              stagger: 0.045,
            },
            0.16,
          )
        }

        const actions = element.querySelector(".action-grid")
        if (actions) {
          intro.from(actions, { y: 14, opacity: 0.8, duration: 0.52 }, 0.16)
        }

        const metrics = element.querySelectorAll(
          ".kpi-card, .admin-kpis > article",
        )
        if (metrics.length) {
          intro.from(
            metrics,
            { y: distance, opacity: 0.82, duration: 0.55, stagger: 0.05 },
            0.18,
          )
        }

        element
          .querySelectorAll<HTMLElement>(
            ".progress-panel, .activity-panel, .admin-charts > section, .matrix-grid-panel, .history-panel, .admin-panel",
          )
          .forEach((section) => {
            const timeline = gsap.timeline({
              scrollTrigger: {
                trigger: section,
                start: "top 91%",
                once: true,
              },
              defaults: {
                ease: "power3.out",
                clearProps: "transform,opacity",
              },
            })

            timeline.from(section, {
              y: distance,
              opacity: 0.86,
              duration: 0.6,
              immediateRender: false,
            })

            const bars = section.querySelectorAll(
              ".quarter-bar, .admin-bar-track > div",
            )
            if (bars.length) {
              timeline.from(
                bars,
                {
                  scaleY: 0.08,
                  transformOrigin: "bottom center",
                  duration: 0.78,
                  stagger: 0.045,
                  immediateRender: false,
                },
                0.1,
              )
            }

            const steps = section.querySelectorAll(".document-timeline > li")
            if (steps.length) {
              timeline.from(
                steps,
                {
                  x: small ? 8 : 14,
                  duration: 0.45,
                  stagger: 0.05,
                  immediateRender: false,
                },
                0.1,
              )
            }
          })

        const active = document.querySelector(".nav-item.active")
        if (active) {
          gsap.from(active, {
            x: small ? 0 : -5,
            duration: 0.32,
            ease: "power2.out",
            clearProps: "transform",
          })
        }

        ScrollTrigger.refresh()
      })
    }, element)

    return () => {
      media.revert()
      context.revert()
    }
  }, [root, route])
}

export function animateDialog(dialog: HTMLElement) {
  const media = gsap.matchMedia()

  const context = gsap.context(() => {
    media.add("screen and (prefers-reduced-motion: no-preference)", () => {
      const surface =
        dialog.querySelector(
          ".detail-drawer, .print-preview-bar, .submit-success-dialog, .admin-review-modal, .admin-undo-dialog, .aum-modal, .notification-all-dialog, .admin-reminder-dialog, .evidence-preview-dialog, .command-palette-dialog, .triwulan-row-modal, .row-detail-dialog, .portal-modal-dialog, .portal-mobile-drawer, .sop-guide-dialog",
        )
      if (!surface) return

      gsap.from(surface, {
        y: 18,
        duration: 0.36,
        ease: "power3.out",
        clearProps: "transform",
      })
    })
  }, dialog)

  return () => {
    media.revert()
    context.revert()
  }
}

export function useLoginMotion(root: RefObject<HTMLDivElement | null>) {
  useLayoutEffect(() => {
    const element = root.current
    if (!element) return

    const media = gsap.matchMedia()
    const context = gsap.context(() => {
      media.add("screen and (prefers-reduced-motion: no-preference)", () => {
        const timeline = gsap.timeline({
          defaults: { ease: "power3.out", clearProps: "transform,opacity" },
        })

        const shell = element.querySelector(".login-shell")
        if (shell) {
          timeline.from(shell, {
            y: 18,
            scale: 0.985,
            opacity: 0.6,
            duration: 0.55,
          })
        }

        const photo = element.querySelector(".login-campus-photo")
        if (photo) {
          timeline.from(
            photo,
            {
              scale: 1.08,
              duration: 1.15,
              ease: "power2.out",
            },
            0,
          )
        }

        const brandItems = element.querySelectorAll(".login-brand-overlay > *")
        if (brandItems.length) {
          timeline.from(
            brandItems,
            {
              y: 16,
              opacity: 0,
              duration: 0.55,
              stagger: 0.09,
            },
            0.16,
          )
        }

        const formItems = element.querySelectorAll(
          ".login-form-head, .login-field, .login-submit-btn",
        )
        if (formItems.length) {
          timeline.from(
            formItems,
            {
              y: 12,
              opacity: 0,
              duration: 0.45,
              stagger: 0.055,
            },
            0.14,
          )
        }
      })
    }, element)

    return () => {
      media.revert()
      context.revert()
    }
  }, [root])
}

export function usePortalMotion(root: RefObject<HTMLDivElement | null>) {
  useLayoutEffect(() => {
    const element = root.current
    if (!element) return

    const media = gsap.matchMedia()
    const context = gsap.context(() => {
      media.add("screen and (prefers-reduced-motion: no-preference)", () => {
        const small = window.matchMedia("(max-width: 767px)").matches

        const heroSection = element.querySelector<HTMLElement>(".portal-hero")
        const heroPhoto = element.querySelector<HTMLElement>(".portal-hero-bg")
        if (heroPhoto) {
          gsap.fromTo(
            heroPhoto,
            { scale: 1.13, yPercent: -3 },
            {
              scale: 1.07,
              yPercent: -3,
              duration: 1.25,
              ease: "power3.out",
            },
          )

          if (!small && heroSection) {
            gsap.fromTo(
              heroPhoto,
              { yPercent: -3 },
              {
                yPercent: 7,
                ease: "none",
                immediateRender: false,
                scrollTrigger: {
                  trigger: heroSection,
                  start: "top top",
                  end: "bottom top",
                  scrub: 0.75,
                },
              },
            )
          }
        }

        const heroGrid = element.querySelector<HTMLElement>(".portal-hero-grid")
        if (heroGrid && heroSection && !small) {
          gsap.fromTo(
            heroGrid,
            { y: 0, opacity: 1 },
            {
              y: -26,
              opacity: 0.78,
              ease: "none",
              immediateRender: false,
              scrollTrigger: {
                trigger: heroSection,
                start: "top top",
                end: "bottom top",
                scrub: 0.65,
              },
            },
          )
        }

        const campusPhoto = element.querySelector<HTMLElement>(
          ".portal-campus-photo",
        )
        const campusPanel = element.querySelector<HTMLElement>(
          ".portal-campus-panel",
        )
        if (campusPhoto && campusPanel && !small) {
          gsap.fromTo(
            campusPhoto,
            { scale: 1.08, yPercent: -5 },
            {
              scale: 1.08,
              yPercent: 5,
              ease: "none",
              scrollTrigger: {
                trigger: campusPanel,
                start: "top bottom",
                end: "bottom top",
                scrub: 0.7,
              },
            },
          )
        }

        // Bi-directional ScrollTrigger reveals: smooth reveal scrolling both DOWN and UP.
        const revealNodes = Array.from(
          element.querySelectorAll<HTMLElement>("[data-portal-reveal]"),
        )
        revealNodes.forEach((node) => {
          const kind = node.dataset.portalReveal ?? "section"
          const rawDelayMs = Number(node.dataset.revealDelay ?? "0")
          const delayDown = Number.isFinite(rawDelayMs)
            ? Math.min(0.22, Math.max(0, rawDelayMs / 1000))
            : 0
          const delayUp = Math.min(0.14, delayDown * 0.65)
          const enterDist =
            kind === "card"
              ? small
                ? 22
                : 36
              : small
                ? 26
                : 44
          const backDist = Math.round(enterDist * 0.72)

          const rect = node.getBoundingClientRect()
          const alreadyVisible =
            rect.top < window.innerHeight * 0.94 && rect.bottom > 24

          if (!alreadyVisible) {
            gsap.set(node, {
              opacity: 0,
              y: rect.top >= window.innerHeight * 0.94 ? enterDist : -backDist,
              scale: 0.985,
            })
          }

          ScrollTrigger.create({
            trigger: node,
            start: "top 92%",
            end: "bottom 8%",
            onEnter: () => {
              gsap.fromTo(
                node,
                { y: enterDist, opacity: 0, scale: 0.985 },
                {
                  y: 0,
                  opacity: 1,
                  scale: 1,
                  duration: 0.72,
                  delay: delayDown,
                  ease: "power3.out",
                  overwrite: "auto",
                  clearProps: "transform",
                },
              )
            },
            onLeave: () => {
              gsap.to(node, {
                y: -Math.round(enterDist * 0.55),
                opacity: 0,
                scale: 0.985,
                duration: 0.34,
                ease: "power2.in",
                overwrite: "auto",
              })
            },
            onEnterBack: () => {
              gsap.fromTo(
                node,
                { y: -backDist, opacity: 0, scale: 0.985 },
                {
                  y: 0,
                  opacity: 1,
                  scale: 1,
                  duration: 0.68,
                  delay: delayUp,
                  ease: "power3.out",
                  overwrite: "auto",
                  clearProps: "transform",
                },
              )
            },
            onLeaveBack: () => {
              gsap.to(node, {
                y: enterDist,
                opacity: 0,
                scale: 0.985,
                duration: 0.34,
                ease: "power2.in",
                overwrite: "auto",
              })
            },
          })
        })

        const handleRefresh = () => ScrollTrigger.refresh()
        window.addEventListener("load", handleRefresh)
        void document.fonts?.ready?.then(handleRefresh)
        ScrollTrigger.refresh()

        return () => {
          window.removeEventListener("load", handleRefresh)
        }
      })
    }, element)

    return () => {
      media.revert()
      context.revert()
    }
  }, [root])
}
