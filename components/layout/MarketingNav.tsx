import Link from "next/link"
import OtwButton from "@/components/ui/otw/OtwButton"
import { UserButton } from "@neondatabase/auth/react"
import { SignedIn, SignedOut } from "@/components/auth/auth-helpers"
import { Menu } from "lucide-react"
import { MobileThemeSwitch, ModeToggle } from "@/components/mode-toggle"
import { BackNavButton } from "@/components/layout/BackNavButton"
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
  SheetClose
} from "@/components/ui/sheet"

import { SignOutButton } from "@/components/auth/SignOutButton"
import { getServerCapabilities } from "@/lib/capabilities"
import OtwBrandLink from "@/components/branding/OtwBrandLink"

function NavLinks() {
  const capabilities = getServerCapabilities({});

  return (
    <>
      <Link 
        href="/pricing" 
        className="text-sm font-medium text-muted-foreground hover:text-secondary transition-colors duration-300"
      >
        Delivery Options
      </Link>
      <Link
        href="/driver/apply"
        className="text-sm font-medium text-muted-foreground hover:text-secondary transition-colors duration-300"
      >
        Drive
      </Link>
      {capabilities.canSeeFranchise ? (
        <Link 
          href="/franchise/apply" 
          className="text-sm font-medium text-muted-foreground hover:text-secondary transition-colors duration-300"
        >
          Franchise
        </Link>
      ) : null}
      <Link
        href="/order"
        className="text-sm font-medium text-muted-foreground hover:text-secondary transition-colors duration-300"
      >
        Request Delivery
      </Link>
    </>
  )
}

export function MarketingNav() {
  const capabilities = getServerCapabilities({});

  return (
    <header className="sticky top-0 z-50 w-full border-b border-border/70 bg-background/80 backdrop-blur supports-[backdrop-filter]:bg-background/60">
      <div className="otw-container flex h-20 items-center justify-between">
        <div className="flex items-center gap-2 sm:gap-3">
          <OtwBrandLink
            imageClassName="h-11 w-11 rounded-lg"
            labelClassName="hidden text-sm tracking-[0.28em] text-foreground sm:block"
            subtitleClassName="hidden sm:block"
            subtitle="On The Way"
          />
          <BackNavButton fallbackHref="/" className="h-8 px-2 sm:h-9 sm:px-3" />
        </div>

        {/* Desktop Navigation */}
        <nav className="hidden md:flex items-center gap-6">
          <NavLinks />
        </nav>

        <div className="flex items-center gap-3">
          <div className="hidden sm:block">
             <ModeToggle />
          </div>

          <SignedIn>
            <OtwButton as="a" href="/dashboard" variant="ghost" size="sm" className="hidden sm:flex">
              Dashboard
            </OtwButton>
            <OtwButton as="a" href="/order" size="sm" className="hidden sm:flex">
              Request Delivery
            </OtwButton>
            <UserButton size="icon" />
          </SignedIn>
          
          <SignedOut>
            <OtwButton as="a" href="/sign-in" variant="ghost" size="sm" className="hidden md:flex">
              Sign In
            </OtwButton>
            <OtwButton as="a" href="/order" variant="outline" size="sm" className="hidden md:flex">
              Request Delivery
            </OtwButton>
            <OtwButton as="a" href="/auth/sign-up" size="sm">
              Create Account
            </OtwButton>
          </SignedOut>

          {/* Mobile Menu */}
          <div className="md:hidden ml-2">
            <Sheet>
              <SheetTrigger asChild>
                <OtwButton variant="ghost" size="icon">
                  <Menu className="h-5 w-5" />
                  <span className="sr-only">Toggle menu</span>
                </OtwButton>
              </SheetTrigger>
              <SheetContent side="right" className="w-[300px] border-l border-border/70 bg-card/95 backdrop-blur-xl text-foreground sm:w-[350px]">
                <SheetHeader className="text-left border-b border-border/70 pb-4 mb-4">
                  <SheetTitle className="text-secondary">Menu</SheetTitle>
                </SheetHeader>
                <div className="flex flex-col gap-6">
                  <nav className="flex flex-col gap-4">
                    <SheetClose asChild>
                      <Link href="/how-it-works" className="text-lg font-medium hover:text-secondary transition-colors duration-300">
                        How It Works
                      </Link>
                    </SheetClose>
                    <SheetClose asChild>
                      <Link href="/pricing" className="text-lg font-medium hover:text-secondary transition-colors duration-300">
                        Delivery Options
                      </Link>
                    </SheetClose>
                    <SheetClose asChild>
                      <Link href="/faq" className="text-lg font-medium hover:text-secondary transition-colors duration-300">
                        FAQ
                      </Link>
                    </SheetClose>
                    <SheetClose asChild>
                      <Link href="/driver/apply" className="text-lg font-medium hover:text-secondary transition-colors duration-300">
                        Drive
                      </Link>
                    </SheetClose>
                    <SheetClose asChild>
                      <Link href="/order" className="text-lg font-medium hover:text-secondary transition-colors duration-300">
                        Request Delivery
                      </Link>
                    </SheetClose>
                    {capabilities.canSeeFranchise ? (
                      <SheetClose asChild>
                        <Link href="/franchise/apply" className="text-lg font-medium hover:text-secondary transition-colors duration-300">
                          Franchise
                        </Link>
                      </SheetClose>
                    ) : null}
                  </nav>
                  
                  <div className="flex flex-col gap-3 pt-4 border-t border-border/70">
                    <MobileThemeSwitch />

                    <SheetClose asChild>
                      <OtwButton as="a" href="/order" className="w-full">
                        Request Delivery
                      </OtwButton>
                    </SheetClose>
                    
                    <SignedOut>
                      <SheetClose asChild>
                        <OtwButton as="a" href="/sign-in" variant="outline" className="w-full">
                          Sign In
                        </OtwButton>
                      </SheetClose>
                    </SignedOut>
                    
                    <SignedIn>
                      <SheetClose asChild>
                        <OtwButton as="a" href="/dashboard" variant="outline" className="w-full">
                          Dashboard
                        </OtwButton>
                      </SheetClose>
                      <SheetClose asChild>
                        <SignOutButton variant="ghost" className="w-full justify-start px-2" />
                      </SheetClose>
                    </SignedIn>
                  </div>
                </div>
              </SheetContent>
            </Sheet>
          </div>
        </div>
      </div>
    </header>
  )
}
