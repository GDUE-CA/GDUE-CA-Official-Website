import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

/**
 * Button 组件 - shadcn/ui 风格
 * 支持多种变体和尺寸，基于 CVA 管理样式
 */
const buttonVariants = cva(
  "inline-flex select-none items-center justify-center gap-2 whitespace-nowrap rounded-full text-sm font-medium transition-all duration-200 [-webkit-touch-callout:none] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0 cursor-pointer",
  {
    variants: {
      variant: {
        default:
          "bg-gradient-to-r from-sky-500 via-sky-600 to-sky-700 text-white shadow-[0_12px_28px_-16px_hsl(199_94%_48%_/_0.6)] hover:brightness-110 hover:shadow-[0_16px_34px_-16px_hsl(199_94%_42%_/_0.7)]",
        destructive:
          "bg-destructive text-destructive-foreground hover:bg-destructive/90",
        outline:
          "border border-white/50 bg-white/45 text-foreground shadow-sm backdrop-blur-xl hover:border-sky-500/40 hover:bg-white/70 dark:border-white/12 dark:bg-white/6 dark:hover:bg-white/10",
        secondary:
          "bg-secondary/80 text-secondary-foreground hover:bg-secondary",
        /** 强调行动（如「加入我们」CTA），全页至多一处 */
        signal:
          "bg-gradient-to-r from-sky-500 to-sky-700 text-white font-semibold shadow-[0_12px_26px_-14px_hsl(199_94%_48%_/_0.6)] hover:brightness-110",
        ghost: "hover:bg-accent hover:text-accent-foreground",
        link: "text-primary underline-offset-4 hover:underline",
      },
      size: {
        default: "h-10 px-5 py-2",
        sm: "h-8 rounded-full px-3.5 text-xs",
        lg: "h-12 rounded-full px-6 text-[15px]",
        icon: "h-10 w-10",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean;
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, ...props }, ref) => {
    const Comp = asChild ? Slot : "button";
    return (
      <Comp
        className={cn(buttonVariants({ variant, size, className }))}
        ref={ref}
        {...props}
      />
    );
  }
);
Button.displayName = "Button";

export { Button, buttonVariants };
