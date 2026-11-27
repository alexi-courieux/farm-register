// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "cn"
import { Slot } from "radix-ui"

/*
 * Field-sized buttons: the smallest is 44px tall, the default 48px, the main action of a
 * screen 56px (size "lg"). Easy to hit with gloves or a wet thumb. A pressed button moves
 * down a pixel, so a tap is felt even in bright light.
 */
const buttonVariants = cva(
  "inline-flex shrink-0 items-center justify-center gap-2 rounded-lg text-center text-base leading-tight font-semibold transition-[color,background-color,border-color,box-shadow,transform] outline-none select-none active:translate-y-px motion-reduce:transition-none motion-reduce:active:translate-y-0 focus-visible:ring-[3px] focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:pointer-events-none disabled:opacity-50 aria-invalid:border-destructive [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-5",
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground shadow-sm hover:bg-primary/90 active:bg-primary/80",
        destructive: "bg-destructive text-destructive-foreground shadow-sm hover:bg-destructive/90 active:bg-destructive/80",
        "destructive-outline": "border-2 border-destructive bg-card text-destructive hover:bg-destructive-soft active:bg-destructive-soft",
        outline: "border-2 border-input bg-card text-foreground hover:bg-accent active:bg-accent",
        secondary: "bg-secondary text-secondary-foreground hover:bg-secondary/80 active:bg-secondary/70",
        ghost: "text-foreground hover:bg-accent active:bg-accent",
        link: "text-primary underline underline-offset-4 hover:decoration-2",
      },
      size: {
        default: "min-h-12 px-5 py-2",
        sm: "min-h-11 px-4 py-1.5",
        lg: "min-h-14 px-6 py-2 text-lg",
        xs: "min-h-11 gap-1.5 px-3 text-sm",
        icon: "size-12",
        "icon-xs": "size-11",
        "icon-sm": "size-11",
        "icon-lg": "size-14",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

function Button({
  className,
  variant = "default",
  size = "default",
  asChild = false,
  ...props
}: React.ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean
  }) {
  const Comp = asChild ? Slot.Root : "button"

  return (
    <Comp
      data-slot="button"
      data-variant={variant}
      data-size={size}
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  )
}

export { Button, buttonVariants }
