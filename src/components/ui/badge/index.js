import { cva } from "class-variance-authority";

export { default as Badge } from "./Badge.vue";

export const badgeVariants = cva(
  "h-5 gap-1 rounded-sm border border-transparent px-2 py-0.5 text-xs font-medium transition-[background-color,border-color,color,box-shadow] duration-200 ease-out motion-reduce:transition-none has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5 [&>svg]:size-3! group/badge inline-flex w-fit shrink-0 items-center justify-center overflow-hidden whitespace-nowrap aria-invalid:border-destructive aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 [&>svg]:pointer-events-none",
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground [a]:hover:bg-primary/80",
        secondary:
          "bg-secondary text-secondary-foreground [a]:hover:bg-secondary/80",
        info: "border-primary/40 bg-primary/15 text-primary",
        success:
          "bg-success/10 text-success [a]:hover:bg-success/20 focus-visible:ring-success/20 dark:bg-success/20 dark:focus-visible:ring-success/40",
        danger:
          "bg-danger/10 text-danger [a]:hover:bg-danger/20 focus-visible:ring-danger/20 dark:bg-danger/20 dark:focus-visible:ring-danger/40",
        destructive: "bg-destructive text-destructive-foreground [a]:hover:bg-destructive-hover",
        outline:
          "border-border text-foreground [a]:hover:bg-muted [a]:hover:text-muted-foreground",
        ghost:
          "hover:bg-muted hover:text-muted-foreground dark:hover:bg-muted/50",
        link: "text-primary underline-offset-4 hover:underline",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  },
);
