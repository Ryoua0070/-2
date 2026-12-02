# Raid dragon spawning is managed by endopen.js.
tellraw @a[hasitem={quantity=2..,item=pa:clover}] {"rawtext":[{"text":"§c클로버는 1개를 초과하여 소지 할 수 없습니다."}]}
clear @a[hasitem={quantity=2..,item=pa:clover}] pa:clover 0 1